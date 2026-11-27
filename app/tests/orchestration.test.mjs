// Orchestrator behavior: idempotency, concurrency, retries, usage accounting, kill conditions, shared wrapper.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, validRequest } from './helpers.mjs';
import { ProviderError } from '../server/providers/errors.mjs';
// BASELINE NOTE (Member 2): tests that verify the bare Handoff A foundation (or plug in a fake later step) boot
// only the Member 1 block via makeApp({ blocks: ['M1'] }); Steps 2-5 are covered in tests/m2-steps.test.mjs.

const submit = (app, cookie, body = { request: validRequest() }, headers = {}) => app.api('POST', '/api/runs', { cookie, body, headers });

test('duplicate create (same Idempotency-Key) returns the same run, no duplicate result/flag/usage', async () => {
  const app = await makeApp();
  try {
    const cookie = await app.login('hiring_manager');
    const req = validRequest(14); // raises START_DATE_SOON
    const a = await submit(app, cookie, { request: req }, { 'Idempotency-Key': 'k-1' });
    const b = await submit(app, cookie, { request: req }, { 'Idempotency-Key': 'k-1' });
    assert.equal(a.status, 201); assert.equal(b.status, 200); assert.equal(b.body.replayed, true);
    assert.equal(a.body.run.run_id, b.body.run.run_id);
    assert.equal(app.store.listAllRuns().length, 1);
    assert.equal(app.store.listStepResults(a.body.run.run_id).length, 1);
    assert.equal(app.store.listFlags(a.body.run.run_id).length, 1);
    assert.equal(app.store.getRun(a.body.run.run_id).token_total, a.body.run.token_total);
    assert.equal(app.providers.mock.calls.length, 1);
    const other = await submit(app, await app.login('run_owner'), { request: req }, { 'Idempotency-Key': 'k-1' });
    assert.notEqual(other.body.run.run_id, a.body.run.run_id, 'keys are scoped per user');
  } finally { await app.close(); }
});

test('duplicate execute of a passed step recognizes persisted state (no second accepted result)', async () => {
  const app = await makeApp();
  try {
    const cookie = await app.login('hiring_manager');
    const r = await submit(app, cookie);
    const id = r.body.run.run_id;
    const again = await app.orchestrator.executeStep(id, 1, { actor: { username: 'hiring_manager', role: 'hiring_manager' } });
    assert.equal(again.replayed, true);
    assert.equal(app.store.listStepResults(id, 1).length, 1);
    assert.equal(app.providers.mock.calls.length, 1);
  } finally { await app.close(); }
});

test('concurrency: two simultaneous executions of the same step -> one runs, the other gets STEP_BUSY', async () => {
  const app = await makeApp();
  try {
    let release; const gate = new Promise((r) => { release = r; });
    const original = app.providers.mock.call.bind(app.providers.mock);
    app.providers.mock.call = async (env) => { await gate; return original(env); };
    const actor = { username: 'hiring_manager', role: 'hiring_manager' };
    const { run } = app.orchestrator.createRun({ actor, request: validRequest() });
    const first = app.orchestrator.executeStep(run.run_id, 1, { actor });
    assert.ok(app.store.isLocked(run.run_id, 1));
    await assert.rejects(app.orchestrator.executeStep(run.run_id, 1, { actor }), (e) => e.code === 'STEP_BUSY');
    const cookie = await app.login('hiring_manager');
    const viaHttp = await app.api('POST', `/api/runs/${run.run_id}/next`, { cookie });
    assert.equal(viaHttp.status, 409); assert.equal(viaHttp.body.error.code, 'STEP_BUSY');
    release();
    const out = await first;
    assert.equal(out.run.status, 'running');
    assert.equal(app.store.listStepResults(run.run_id, 1).length, 1);
    assert.equal(app.store.isLocked(run.run_id, 1), false, 'lock released');
  } finally { await app.close(); }
});

test('technical retries: 2 transient failures then success = 3 attempts, history kept, retry count separate from revision', async () => {
  const app = await makeApp();
  try {
    const cookie = await app.login('hiring_manager');
    app.providers.mock.injectFailure('transport', 2);
    const r = await submit(app, cookie);
    assert.equal(r.status, 201); assert.equal(r.body.run.status, 'running');
    const id = r.body.run.run_id;
    const h = app.store.listStepResults(id, 1);
    assert.deepEqual(h.map((x) => [x.attempt, x.status, x.revision]), [[1, 'failed', 1], [2, 'failed', 1], [3, 'passed', 1]]);
    assert.equal(h[0].output.error_code, 'PROVIDER_TRANSPORT');
  } finally { await app.close(); }
});

test('retries exhausted -> status failed, manual retry resumes without duplicating accepted state', async () => {
  const app = await makeApp();
  try {
    const cookie = await app.login('hiring_manager');
    app.providers.mock.injectFailure('transport', 3);
    const r = await submit(app, cookie);
    assert.equal(r.status, 502); assert.equal(r.body.error.code, 'STEP_FAILED'); assert.equal(r.body.run.status, 'failed');
    const id = r.body.run.run_id;
    assert.equal(app.store.listStepResults(id, 1).length, 3);
    const retry = await app.api('POST', `/api/runs/${id}/retry`, { cookie });
    assert.equal(retry.status, 200); assert.equal(retry.body.run.status, 'running'); assert.equal(retry.body.run.current_step, 2);
    assert.equal(app.store.listStepResults(id, 1).length, 4);
    assert.equal(app.store.listStepResults(id, 1).filter((x) => x.status === 'passed').length, 1);
    const bad = await app.api('POST', `/api/runs/${id}/retry`, { cookie });
    assert.equal(bad.status, 409);
  } finally { await app.close(); }
});

test('no-credit/quota error stops after ONE attempt and is retryable later (14A.6)', async () => {
  const app = await makeApp();
  try {
    const cookie = await app.login('hiring_manager');
    app.providers.mock.injectFailure('no_credit', 1);
    const r = await submit(app, cookie);
    assert.equal(r.body.run.status, 'failed');
    assert.equal(app.store.listStepResults(r.body.run.run_id, 1).length, 1);
    assert.equal(app.store.listStepResults(r.body.run.run_id, 1)[0].output.error_code, 'PROVIDER_NO_CREDIT');
    assert.equal(app.store.getRun(r.body.run.run_id).token_total, 0, 'no usage when the provider billed nothing');
    const retry = await app.api('POST', `/api/runs/${r.body.run.run_id}/retry`, { cookie });
    assert.equal(retry.body.run.status, 'running');
  } finally { await app.close(); }
});

test('invalid JSON from the model is billable and retried with validation context (schema retry up to 2)', async () => {
  const app = await makeApp();
  try {
    const cookie = await app.login('hiring_manager');
    app.providers.mock.injectFailure('invalid_json', 2);
    const r = await submit(app, cookie);
    assert.equal(r.body.run.status, 'running');
    const id = r.body.run.run_id; const rows = app.store.listStepResults(id, 1);
    assert.deepEqual(rows.map((x) => x.status), ['failed', 'failed', 'passed']);
    assert.ok(rows[0].input_tokens > 0, 'billable usage counted though parsing failed');
    const sum = rows.reduce((s, x) => s + x.input_tokens + x.output_tokens, 0);
    assert.equal(app.store.getRun(id).token_total, sum, 'run token total == sum of persisted usage records');
  } finally { await app.close(); }
});

test('model output that fails Step 1 schema is retried then fails (never persisted as accepted)', async () => {
  const app = await makeApp();
  try {
    app.providers.mock.registerResponder = undefined;
    const cookie = await app.login('hiring_manager');
    const original = app.providers.mock.call.bind(app.providers.mock);
    app.providers.mock.call = async (env) => { const o = await original(env); o.response.output = { status: 'passed' }; return o; };
    const r = await submit(app, cookie);
    assert.equal(r.status, 502);
    const rows = app.store.listStepResults(r.body.run.run_id, 1);
    assert.equal(rows.length, 3); assert.ok(rows.every((x) => x.status === 'failed')); assert.equal(app.store.getCurrentResult(r.body.run.run_id, 1), null);
  } finally { await app.close(); }
});

test('code is authoritative: a lying model cannot turn an incomplete request into a pass', async () => {
  const app = await makeApp();
  try {
    const cookie = await app.login('hiring_manager');
    const original = app.providers.mock.call.bind(app.providers.mock);
    app.providers.mock.call = async (env) => { const o = await original(env); o.response.output = { status: 'passed', missing_fields: [], flags: [], validated_request: env.request }; return o; };
    const bad = validRequest(); delete bad.location;
    const r = await submit(app, cookie, { request: bad });
    assert.equal(r.body.run.status, 'returned'); assert.deepEqual(r.body.steps[0].current.output.missing_fields, ['location']);
    assert.equal(app.store.listLogs(r.body.run.run_id).find((l) => l.agent === 'Intake').retrieved.model_agreed_with_code, false);
  } finally { await app.close(); }
});

test('K4: per-run token cap guard stops before a call, run killed, usage recorded', async () => {
  const app = await makeApp({ overrides: { tokenCap: 5 } });
  try {
    const cookie = await app.login('hiring_manager');
    const actor = { username: 'hiring_manager', role: 'hiring_manager' };
    const { run } = app.orchestrator.createRun({ actor, request: validRequest() });
    app.store.addUsage(run.run_id, 5, 0);
    const r = await app.orchestrator.executeStep(run.run_id, 1, { actor });
    assert.equal(r.run.status, 'killed'); assert.match(r.run.kill_reason, /^K4:/);
    assert.equal(app.providers.mock.calls.length, 0);
    const flags = app.store.listFlags(run.run_id); assert.equal(flags[0].code, 'K4');
    void cookie;
  } finally { await app.close(); }
});

test('K2: an agent attempting to clear a flag kills the run and the flag stays open', async () => {
  const app = await makeApp({ blocks: ['M1'] });
  try {
    const actor = { username: 'run_owner', role: 'run_owner' };
    app.orchestrator.registerStep({
      step: 2, agent: 'TestAgent', instructionKb: 'KB-AGT-01-v1', kbRefs: ['KB-REQ-v1'], validateOutput: () => [],
      async run() { return { output: { ok: true }, flags_cleared: ['F1'] }; },
    });
    const { run } = app.orchestrator.createRun({ actor, request: validRequest(14) });
    await app.orchestrator.executeStep(run.run_id, 1, { actor });
    assert.equal(app.store.listFlags(run.run_id)[0].status, 'open');
    const out = await app.orchestrator.executeStep(run.run_id, 2, { actor });
    assert.equal(out.run.status, 'killed'); assert.match(out.run.kill_reason, /^K2:/);
    assert.equal(app.store.listFlags(run.run_id).find((f) => f.code === 'START_DATE_SOON').status, 'open', 'prior flag preserved');
    assert.ok(app.store.listFlags(run.run_id).some((f) => f.code === 'K2'));
  } finally { await app.close(); }
});

test('K1: a numeric object with an unresolved ref kills the run and rolls back the step commit', async () => {
  const app = await makeApp({ blocks: ['M1'] });
  try {
    const actor = { username: 'run_owner', role: 'run_owner' };
    app.orchestrator.registerStep({
      step: 2, agent: 'TestAgent', instructionKb: 'KB-AGT-01-v1', kbRefs: ['KB-REQ-v1'], validateOutput: () => [],
      async run() { return { output: { pay: { value: 99, ref: 'S7' } } }; },
    });
    const { run } = app.orchestrator.createRun({ actor, request: validRequest() });
    await app.orchestrator.executeStep(run.run_id, 1, { actor });
    const out = await app.orchestrator.executeStep(run.run_id, 2, { actor });
    assert.equal(out.run.status, 'killed'); assert.match(out.run.kill_reason, /^K1:/);
    assert.equal(app.store.getCurrentResult(run.run_id, 2).status, 'killed');
    assert.equal(app.store.listStepResults(run.run_id, 2).filter((x) => x.status === 'passed').length, 0);
    const log = app.store.listLogs(run.run_id).find((l) => l.step === 2);
    assert.equal(log.retrieved.evidence.failures[0].ref, 'S7');
  } finally { await app.close(); }
});

test('shared wrapper: a later member step plugs in, uses upstream accepted output, registers sources/calculations/flags atomically', async () => {
  const app = await makeApp({ blocks: ['M1'] });
  try {
    const actor = { username: 'run_owner', role: 'run_owner' };
    app.orchestrator.registerStep({
      step: 2, agent: 'FutureStep2', instructionKb: 'KB-AGT-01-v1', kbRefs: ['KB-REQ-v1'], validateOutput: () => [],
      async run(ctx) {
        const s1 = ctx.upstream(1);
        assert.equal(s1.status, 'passed'); assert.equal(ctx.webSearchAllowed, true);
        return {
          output: { echo_title: s1.validated_request.title, gap: { value: -12, ref: 'C4' } },
          sources: [
            { url: 'https://bls.gov/x', domain: 'bls.gov', retrieved_at: new Date().toISOString(), figure_or_quote: '$70,000', passed_tests: { domain: true, date: true, location_level: true, logged: true }, used_by_step: 2 },
            { url: 'https://bad.example/x', domain: 'bad.example', retrieved_at: new Date().toISOString(), figure_or_quote: '$1', passed_tests: { domain: false, date: true, location_level: true, logged: true } },
          ],
          calculations: [{ calc_id: 'C4', formula: '(budget_mid - p50)/p50*100', inputs_refs: ['REQ.budget_min', 'S1'], result: -12 }],
          flags_raised: [{ code: 'E1', message: 'budget below market' }],
        };
      },
    });
    const { run } = app.orchestrator.createRun({ actor, request: validRequest() });
    await app.orchestrator.executeStep(run.run_id, 1, { actor });
    const out = await app.orchestrator.executeStep(run.run_id, 2, { actor });
    assert.equal(out.run.status, 'running'); assert.equal(out.run.current_step, 3);
    assert.deepEqual(app.store.listSources(run.run_id).map((s) => s.source_id), ['S1'], 'failing source dropped, passing source gets stable S1');
    assert.equal(app.store.listCalculations(run.run_id)[0].calc_id, 'C4');
    assert.ok(app.store.listFlags(run.run_id).some((f) => f.code === 'E1' && f.raised_by_step === 2));
    assert.deepEqual(app.store.listLogs(run.run_id).find((l) => l.step === 2).retrieved.sources_dropped.map((d) => d.reason), ['SOURCE_FAILED_FITNESS:domain']);
  } finally { await app.close(); }
});

test('token/cost totals equal the sum of persisted step usage; mock cost is zero and priced', async () => {
  const app = await makeApp();
  try {
    const cookie = await app.login('hiring_manager');
    const r = await submit(app, cookie);
    const log = await app.api('GET', `/api/runs/${r.body.run.run_id}/log`, { cookie });
    assert.equal(log.body.usage.sum_matches_total, true); assert.ok(log.body.usage.token_total > 0);
    assert.equal(log.body.usage.cost_usd, 0);
    assert.equal(log.body.usage.per_attempt[0].model_id, 'mock-1');
  } finally { await app.close(); }
});

test('prompt/KB versions and app/contract versions are stored on the run', async () => {
  const app = await makeApp({ blocks: ['M1'] });
  try {
    const cookie = await app.login('hiring_manager');
    const r = await submit(app, cookie);
    const pv = r.body.run.prompt_versions;
    assert.deepEqual(pv.prompts, { 1: 'KB-AGT-01-v1' }); assert.deepEqual(pv.kb, ['KB-REQ-v1']); assert.equal(pv.contract_version, '1.1'); assert.ok(pv.app_version);
  } finally { await app.close(); }
});

test('audit log records every attempt with the required fields', async () => {
  const app = await makeApp();
  try {
    const cookie = await app.login('hiring_manager');
    app.providers.mock.injectFailure('transport', 1);
    const r = await submit(app, cookie, { request: validRequest(14) });
    const logs = app.store.listLogs(r.body.run.run_id);
    const intake = logs.filter((l) => l.agent === 'Intake');
    assert.equal(intake.length, 2);
    const last = intake.at(-1);
    assert.equal(last.instruction_version, 'KB-AGT-01-v1'); assert.equal(last.asked_by, 'hiring_manager');
    assert.deepEqual(last.retrieved.kb_files_read, ['KB-REQ-v1']); assert.deepEqual(last.flags_raised, ['START_DATE_SOON']);
    assert.match(last.timestamp, /Z$/); assert.ok(last.next_action);
    assert.ok(logs.some((l) => l.agent === 'platform' && /created/i.test(l.answer_summary)));
  } finally { await app.close(); }
});

test('mock provider failure helper is not reachable over HTTP', async () => {
  const app = await makeApp();
  try {
    const cookie = await app.login('run_owner');
    assert.equal((await app.api('POST', '/api/settings/mock', { cookie, body: { fail: 1 } })).status, 404);
    void ProviderError;
  } finally { await app.close(); }
});

test('a schema retry sends the validation errors back to the model for EVERY step (Section 21.11), not just the steps that remembered to', async () => {
  const app = await makeApp({ blocks: ['M1'] });
  try {
    const actor = { username: 'hiring_manager', role: 'hiring_manager' };
    const seen = [];
    app.orchestrator.registerStep({
      step: 2, agent: 'ForgetfulStep', instructionKb: 'KB-AGT-01-v1', kbRefs: ['KB-REQ-v1'],
      validateOutput: (o) => (o?.good === true ? [] : ['good must be true', 'second problem']),
      async run(ctx) { const r = await ctx.callModel({ inputs: { note: 'does not forward validationErrors itself' } }); return { output: r.output }; },
    });
    app.providers.mock.registerResponder(2, (env) => { seen.push(env.inputs); return { output: { good: seen.length >= 3 } }; });
    const { run } = app.orchestrator.createRun({ actor, request: validRequest(77) });
    await app.orchestrator.executeStep(run.run_id, 1, { actor });
    const out = await app.orchestrator.executeStep(run.run_id, 2, { actor });
    assert.equal(out.run.current_step, 3);
    assert.equal(seen.length, 3);
    assert.ok(!('previous_validation_errors' in seen[0]), 'the first attempt has no errors to report');
    assert.deepEqual(seen[1].previous_validation_errors, ['good must be true', 'second problem']);
    assert.deepEqual(seen[2].previous_validation_errors, ['good must be true', 'second problem']);
    assert.equal(seen[1].note, 'does not forward validationErrors itself', 'the step\'s own inputs are preserved');
  } finally { await app.close(); }
});
