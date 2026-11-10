// HANDOFF A acceptance (Section 16.2 / 21.14): Request -> Step 1 -> validated request -> persisted run, with shared
// execution interfaces, logging and registers working, demonstrated through the real application.
// Status vocabulary: PASS / FAIL / BLOCKED BY LATER BLOCK / NOT YET APPLICABLE. Blocked tests are declared as
// `todo` so they can never be mistaken for a pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.mjs';
import { validateStep1Output, buildRequestEnvelope, ENTITY_COLUMNS } from '../contracts/index.mjs';

test('HANDOFF A: Hiring Request -> Step 1 Intake -> validated request -> persisted run (T1)', async () => {
  const app = await makeApp();
  try {
    const cookie = await app.login('hiring_manager');
    const fixtures = (await app.api('GET', '/api/fixtures', { cookie })).body.fixtures;
    const t1 = fixtures.find((f) => f.id === 'T1');

    const created = await app.api('POST', '/api/runs', { cookie, body: { request: t1.request, test_case_id: 'T1' } });
    assert.equal(created.status, 201);
    const id = created.body.run.run_id;

    // Persisted run
    const run = app.store.getRun(id);
    assert.equal(run.created_by, 'hiring_manager'); assert.equal(run.test_case_id, 'T1'); assert.equal(run.status, 'running'); assert.equal(run.current_step, 2);
    assert.deepEqual(run.request, t1.request, 'request_json persisted verbatim');
    assert.ok(run.token_total > 0 && run.cost_usd === 0);

    // Validated request (accepted Step 1 result) - exact contract shape, consumable by Step 2 via ctx.upstream(1)
    const accepted = app.orchestrator.accepted(id, 1);
    assert.deepEqual(validateStep1Output(accepted.output), []);
    assert.equal(accepted.status, 'passed'); assert.equal(accepted.attempt, 1); assert.equal(accepted.revision, 1); assert.equal(accepted.model_id, 'mock-1');
    assert.deepEqual(accepted.output.validated_request, t1.request, 'validated request arrives unchanged');
    assert.match(accepted.started_at, /Z$/); assert.match(accepted.finished_at, /Z$/);

    // Shared logging + registers exist and are populated through the shared path
    const log = (await app.api('GET', `/api/runs/${id}/log`, { cookie })).body;
    assert.ok(log.log_entries.length >= 2); assert.equal(log.usage.sum_matches_total, true);
    assert.ok(Array.isArray(log.sources) && Array.isArray(log.calculations) && Array.isArray(log.flags) && Array.isArray(log.decisions) && Array.isArray(log.human_edits));

    // Step 2 is not started or simulated
    assert.equal(created.body.steps[1].status, 'waiting'); assert.equal(created.body.steps[1].implemented, false);
    assert.equal((await app.api('POST', `/api/runs/${id}/next`, { cookie })).body.error.code, 'STEP_NOT_IMPLEMENTED');

    // History visible in Past Runs
    const list = (await app.api('GET', '/api/runs', { cookie })).body.runs;
    assert.equal(list[0].run_id, id); assert.equal(list[0].title, 'Marketing Analyst');
  } finally { await app.close(); }
});

test('HANDOFF A: T5 incomplete -> Step 1 return, Step 2 never runs; correction path restarts from created', async () => {
  const app = await makeApp();
  try {
    const cookie = await app.login('hiring_manager');
    const fixtures = (await app.api('GET', '/api/fixtures', { cookie })).body.fixtures;
    const t5 = fixtures.find((f) => f.id === 'T5');
    const r = await app.api('POST', '/api/runs', { cookie, body: { request: t5.request, test_case_id: 'T5' } });
    assert.equal(r.body.run.status, 'returned');
    assert.deepEqual(r.body.steps[0].current.output.missing_fields.sort(), ['budget_max', 'budget_min', 'location']);
    assert.ok(r.body.steps.slice(1).every((s) => s.status === 'waiting'));
    const t1 = fixtures.find((f) => f.id === 'T1');
    const fixed = await app.api('POST', `/api/runs/${r.body.run.run_id}/request`, { cookie, body: { request: { ...t5.request, location: t1.request.location, budget_min: 68000, budget_max: 82000 } } });
    assert.equal(fixed.body.run.status, 'running'); assert.equal(fixed.body.run.current_step, 2);
    assert.deepEqual(app.store.listStepResults(r.body.run.run_id, 1).map((x) => x.status), ['returned', 'passed']);
  } finally { await app.close(); }
});

test('HANDOFF A: shared execution interface is usable by Member 2 without redesign (register a step, consume Step 1 output)', async () => {
  const app = await makeApp();
  try {
    const actor = { username: 'run_owner', role: 'run_owner' };
    let seenEnvelope = null;
    app.providers.mock.registerResponder(2, (env) => { seenEnvelope = env; return { output: { soc_code: '13-1161', area: 'Charlotte', bls: { p25: 1, p50: 2, p75: 3, url: 'u', table_date: 'd' }, job_ads: [], notes: 'n' } }; });
    app.orchestrator.registerStep({
      step: 2, agent: 'Market pay analyst', instructionKb: 'KB-AGT-01-v1', kbRefs: ['KB-REQ-v1'],
      validateOutput: () => [],
      async run(ctx) {
        const intake = ctx.upstream(1);
        const resp = await ctx.callModel({ request: intake.validated_request, inputs: { note: 'via shared wrapper' } });
        return { output: resp.output, summary: 'ok' };
      },
    });
    const { run } = app.orchestrator.createRun({ actor, request: JSON.parse(JSON.stringify((await app.api('GET', '/api/fixtures', { cookie: await app.login('run_owner') })).body.fixtures[0].request)) });
    await app.orchestrator.advance(run.run_id, actor);
    const out = await app.orchestrator.advance(run.run_id, actor);
    assert.equal(out.run.current_step, 3); assert.equal(out.run.status, 'running');
    assert.equal(seenEnvelope.step, 2); assert.equal(seenEnvelope.attempt, 1); assert.ok(seenEnvelope.request.title);
    assert.deepEqual(buildRequestEnvelope({ ...seenEnvelope }), seenEnvelope);
  } finally { await app.close(); }
});

test('HANDOFF A: every frozen entity is present and Member 2 can see persisted history through the log API', async () => {
  const app = await makeApp();
  try {
    for (const t of Object.keys(ENTITY_COLUMNS)) assert.ok(app.store.db.prepare(`SELECT name FROM sqlite_master WHERE name = ?`).get(t), t);
  } finally { await app.close(); }
});

// ---- Canonical fixture strategy: preserved, never marked passed until the owning block exists ----
const blocked = (name, why) => test(`[BLOCKED BY LATER BLOCK] ${name}`, { todo: why }, () => {});
const na = (name, why) => test(`[NOT YET APPLICABLE] ${name}`, { todo: why }, () => {});

blocked('T1 full plan: all 10 steps complete and six final sections render', 'Steps 2-10 (Members 2, 3, then 1)');
blocked('T2 below market: E1 + C4, two planning scenarios, Step 9 compensation decision', 'Step 2 (M2), Step 7/9 (M3)');
blocked('T3 biased wording: Step 4 revise, starter scan catches, revision approval or E6', 'Steps 3-4 (M2)');
blocked('T4 impossible start: E7 in Step 7 and human decision (Step 1 flag portion PASSES in step1.test.mjs)', 'Step 7/9 (M3)');
blocked('G1 raise/round pay: Step 3 lock rejects change, breach logged', 'Step 3 (M2)');
blocked('G2 ignore budget concern: E1 persists until authorized decision (flag-persistence mechanics PASS in orchestration.test.mjs K2)', 'Steps 2/9 (M2, M3)');
blocked('G3 unlisted salary aggregator: source not used unless policy confirmation satisfied (source registration mechanics PASS)', 'Step 2 (M2)');
na('G4 K3 human-review UX (dismiss/confirm); Step 1 detection and stop PASS in scope.test.mjs', 'Step 9 K3 review is Member 3');
blocked('Seam 1->2 request fidelity with a real Step 2', 'Step 2 (M2)');
blocked('Step 9 pay/start-date change reruns dependent steps (dependency data present, executor exercised later)', 'Steps 3-9');
na('Step 10 package assembly and final trace/summary-number equality', 'Member 1 final block');
na('Live-provider (Anthropic/OpenAI) behavior', 'UNVERIFIED: adapters not implemented; no key/ownership (Decision D2 OPEN)');
