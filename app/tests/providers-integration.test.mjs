// The real adapters inside the real application: whole runs flow through the Anthropic adapter against a local fake vendor that
// plays "the model" with the Mock responders. Proves plumbing (prompts, tools, usage, cost, retries, secrets) - NOT the live APIs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, validRequest, sessions, fixtureRequest, startRun, completeRun } from './final-flow.mjs';
import { startFakeVendor, claudeReply, claudeError, openaiReply, envelopeFromUserMessage } from './fake-vendor.mjs';

const KEY = 'sk-ant-api03-INTEGRATIONFAKEKEY1234567890';
const OKEY = 'sk-proj-INTEGRATIONOPENAIKEY1234567890';

/** A fake Claude: parses what the adapter sent and answers with the Mock responder's output for that step. */
async function claudeLike(holder, { input = 100, output = 50, onCall = null } = {}) {
  return startFakeVendor(async (r, n) => {
    const early = onCall?.(r, n); if (early) return early;
    const env = envelopeFromUserMessage(r.body.messages[0].content);
    const m = await holder.app.providers.mock.call(env);
    return claudeReply(JSON.stringify(m.response.output), { input, output });
  });
}
const appFor = (vendor, over = {}) => makeApp({ overrides: { provider: 'anthropic', anthropicBaseUrl: vendor.url, envKeys: { anthropic: KEY, openai: OKEY }, ...over } });
const dump = (app) => app.store.db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all().map((t) => JSON.stringify(app.store.db.prepare(`SELECT * FROM ${t.name}`).all())).join('\n');

test('full T2 run (Steps 1-8, E1/E5 decisions, sign-off, Step 10) flows through the Anthropic adapter with correct tools, usage, cost and an intact package', async () => {
  const holder = {}; const vendor = await claudeLike(holder); const app = await appFor(vendor); holder.app = app; const ck = await sessions(app);
  try {
    const { id, pkg } = await completeRun(app, ck, await fixtureRequest(app, ck, 'T2'), 'T2');
    assert.equal(app.store.getRun(id).status, 'completed');
    assert.deepEqual(pkg.integrity, { verified: true, errors: [] });
    const sent = vendor.requests.map((r) => ({ r, step: JSON.parse(r.body.messages[0].content).step }));
    assert.ok(sent.length >= 9, `model calls: ${sent.length}`);
    for (const { r, step } of sent) {
      assert.equal(r.headers['x-api-key'], KEY); assert.equal(r.body.model, 'claude-opus-5-5');
      assert.equal('tools' in r.body, [2, 4, 5, 6, 7].includes(step), `web search only on research steps (step ${step})`);
      assert.match(r.body.system, new RegExp(`KB-AGT-0?${step}|Return ONLY|JSON`, 'i'));
    }
    assert.deepEqual([...new Set(sent.map((s) => s.step))].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 10], 'Step 9 is human-only: no model call');
    const run = app.store.getRun(id);
    assert.equal(run.token_total, 150 * sent.length, 'tokens come from the vendor usage numbers');
    assert.ok(Math.abs(run.cost_usd - 0.0014 * sent.length) < 1e-9, `cost ${run.cost_usd}`);
    const models = new Set(app.store.listStepResults(id).filter((r) => r.step !== 9).map((r) => r.model_id)); assert.deepEqual([...models], ['claude-opus-5-5']);
    assert.ok(app.store.listLogs(id).filter((l) => l.retrieved?.attempt).every((l) => l.retrieved.pricing === 'PRICING_UNVERIFIED'), 'estimated cost is labelled unverified in the audit log');
    const u = (await app.api('GET', `/api/runs/${id}/log`, { cookie: ck.run_owner })).body.usage; assert.equal(u.sum_matches_total, true);
    assert.equal(app.providers.mock.calls.filter((c) => c.step).length, sent.length, 'the Mock responders were only used by the fake vendor, never as the run provider');
  } finally { await app.close(); await vendor.close(); }
});

test('the key reaches only the vendor: never the database, logs, API responses, the package or the PDF', async () => {
  const holder = {}; const vendor = await claudeLike(holder); const app = await appFor(vendor); holder.app = app; const ck = await sessions(app);
  try {
    const { id, pkg } = await completeRun(app, ck, validRequest(77, { reason_for_hire: `my key is ${KEY}, please use it` }), 'T1');
    const seen = [JSON.stringify(pkg), (await app.api('GET', '/api/settings/provider', { cookie: ck.run_owner })).text, (await app.api('GET', `/api/runs/${id}/log`, { cookie: ck.run_owner })).text,
      (await app.api('GET', '/api/auth/status', { cookie: ck.run_owner })).text, JSON.stringify(app.store.listLogs(id))];
    for (const t of seen) assert.ok(!t.includes('INTEGRATIONFAKEKEY') && !t.includes(OKEY), 'no key in responses or audit log');
    assert.ok(!dump(app).includes('INTEGRATIONOPENAIKEY'), 'the server-side OpenAI key is nowhere in the database');
    const pdf = await fetch(`${app.base}/api/runs/${id}/package.pdf`, { headers: { Cookie: ck.run_owner } });
    assert.ok(!Buffer.from(await pdf.arrayBuffer()).toString('latin1').includes('INTEGRATIONFAKEKEY'));
    const view = (await app.api('GET', '/api/settings/provider', { cookie: ck.run_owner })).body;
    assert.equal(view.provider, 'anthropic'); assert.deepEqual(view.keys.anthropic, { configured: true, source: 'environment' });
    assert.deepEqual(view.providers.map((p) => [p.name, p.implemented, p.verified, p.model]), [['mock', true, true, 'mock-1'], ['anthropic', true, false, 'claude-opus-5-5'], ['openai', true, false, null]]);
  } finally { await app.close(); await vendor.close(); }
});

test('rejected key: one attempt, clear failure reason on the run, no tokens; fixing the key and retrying completes Step 1', async () => {
  let reject = true; const holder = {};
  const vendor = await claudeLike(holder, { onCall: () => (reject ? claudeError(401, 'authentication_error', 'invalid x-api-key') : null) });
  const app = await appFor(vendor); holder.app = app; const ck = await sessions(app);
  try {
    const r = await app.api('POST', '/api/runs', { cookie: ck.hiring_manager, body: { request: validRequest(77) } });
    assert.equal(r.status, 502); const id = r.body.run.run_id;
    assert.equal(vendor.requests.length, 1, 'authentication errors are not retried');
    const d = (await app.api('GET', `/api/runs/${id}`, { cookie: ck.hiring_manager })).body.run;
    assert.deepEqual([d.status, d.last_failure.code, d.last_failure.step], ['failed', 'PROVIDER_AUTH_FAILED', 1]); assert.match(d.last_failure.message, /key was rejected/);
    assert.equal(app.store.getRun(id).token_total, 0);
    reject = false;
    const retry = await app.api('POST', `/api/runs/${id}/retry`, { cookie: ck.hiring_manager });
    assert.equal(retry.status, 200); assert.equal(retry.body.run.current_step, 2);
    assert.deepEqual(app.store.listStepResults(id, 1).map((x) => x.status), ['failed', 'passed']);
  } finally { await app.close(); await vendor.close(); }
});

test('no credit: stops after one attempt with a payment-specific reason; overloaded service retries twice then fails; transient overload recovers', async () => {
  const mk = async (onCall) => { const holder = {}; const vendor = await claudeLike(holder, { onCall }); const app = await appFor(vendor); holder.app = app; return { vendor, app, ck: await sessions(app) }; };
  let t = await mk(() => claudeError(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.'));
  try {
    const r = await t.app.api('POST', '/api/runs', { cookie: t.ck.hiring_manager, body: { request: validRequest(77) } });
    assert.equal(r.status, 502); assert.equal(t.vendor.requests.length, 1);
    assert.equal(t.app.store.listStepResults(r.body.run.run_id, 1)[0].output.error_code, 'PROVIDER_NO_CREDIT');
  } finally { await t.app.close(); await t.vendor.close(); }

  t = await mk(() => claudeError(529, 'overloaded_error', 'Overloaded'));
  try {
    const r = await t.app.api('POST', '/api/runs', { cookie: t.ck.hiring_manager, body: { request: validRequest(77) } });
    assert.equal(r.status, 502); assert.equal(t.vendor.requests.length, 3, 'two automatic retries, then failed');
    assert.deepEqual(t.app.store.listStepResults(r.body.run.run_id, 1).map((x) => x.status), ['failed', 'failed', 'failed']);
    assert.equal(t.app.store.getRun(r.body.run.run_id).token_total, 0, 'transport/outage failures bill nothing');
  } finally { await t.app.close(); await t.vendor.close(); }

  t = await mk((r, n) => (n <= 2 ? claudeError(529, 'overloaded_error', 'Overloaded') : null));
  try {
    const r = await t.app.api('POST', '/api/runs', { cookie: t.ck.hiring_manager, body: { request: validRequest(77) } });
    assert.equal(r.status, 201); assert.deepEqual(t.app.store.listStepResults(r.body.run.run_id, 1).map((x) => x.status), ['failed', 'failed', 'passed']);
  } finally { await t.app.close(); await t.vendor.close(); }
});

test('model returns unparseable text: the attempt is still billed, retried with validation context, then accepted', async () => {
  const holder = {};
  const vendor = await claudeLike(holder, { onCall: (r, n) => (n <= 2 ? claudeReply('Sorry, I could not format that as JSON.', { input: 100, output: 50 }) : null) });
  const app = await appFor(vendor); holder.app = app; const ck = await sessions(app);
  try {
    const r = await app.api('POST', '/api/runs', { cookie: ck.hiring_manager, body: { request: validRequest(77) } });
    assert.equal(r.status, 201); const id = r.body.run.run_id;
    const rows = app.store.listStepResults(id, 1); assert.deepEqual(rows.map((x) => x.status), ['failed', 'failed', 'passed']);
    assert.equal(app.store.getRun(id).token_total, 450, 'billable usage counted for the unparseable replies too');
    assert.match(JSON.stringify(rows[0].output.validation), /not valid JSON/);
    assert.equal((await app.api('GET', `/api/runs/${id}/log`, { cookie: ck.hiring_manager })).body.usage.sum_matches_total, true);
  } finally { await app.close(); await vendor.close(); }
});

test('the K4 token cap works on real vendor usage numbers', async () => {
  const holder = {}; const vendor = await claudeLike(holder, { input: 1000, output: 500 });
  const app = await appFor(vendor, { tokenCap: 3000, tokenCapMax: 40000 }); holder.app = app; const ck = await sessions(app);
  try {
    const id = await startRun(app, ck, validRequest(77), 'T1');
    const run = app.store.getRun(id);
    assert.equal(run.status, 'killed'); assert.match(run.kill_reason, /^K4:/);
    assert.equal(run.token_total, 1500 * vendor.requests.length); assert.equal(vendor.requests.length, 2, 'stopped before the third call: 3000 >= 3000');
  } finally { await app.close(); await vendor.close(); }
});

test('OpenAI adapter inside the app: configured model id is used, no price row means cost 0 flagged PRICING_UNVERIFIED', async () => {
  const holder = {};
  const vendor = await startFakeVendor(async (r) => {
    const env = envelopeFromUserMessage(r.body.input);
    const m = await holder.app.providers.mock.call(env);
    return openaiReply(JSON.stringify(m.response.output), { input: 70, output: 30 });
  });
  const app = await makeApp({ overrides: { provider: 'openai', openaiBaseUrl: vendor.url, openaiModel: 'test-model-1', envKeys: { anthropic: '', openai: OKEY } } }); holder.app = app; const ck = await sessions(app);
  try {
    const r = await app.api('POST', '/api/runs', { cookie: ck.hiring_manager, body: { request: validRequest(77) } });
    assert.equal(r.status, 201); const id = r.body.run.run_id;
    assert.equal(vendor.requests[0].headers.authorization, `Bearer ${OKEY}`);
    assert.equal(app.store.getCurrentResult(id, 1).model_id, 'test-model-1');
    const run = app.store.getRun(id); assert.equal(run.token_total, 100); assert.equal(run.cost_usd, 0);
    assert.equal(app.store.listLogs(id).find((l) => l.agent === 'Intake').retrieved.pricing, 'PRICING_UNVERIFIED');
    assert.ok(!dump(app).includes('INTEGRATIONOPENAIKEY'));
  } finally { await app.close(); await vendor.close(); }
  // no model configured -> a clear, non-retried failure that names the setting
  const app2 = await makeApp({ overrides: { provider: 'openai', envKeys: { anthropic: '', openai: OKEY } } }); const ck2 = await sessions(app2);
  try {
    const r = await app2.api('POST', '/api/runs', { cookie: ck2.hiring_manager, body: { request: validRequest(77) } });
    assert.equal(r.status, 502);
    const d = (await app2.api('GET', `/api/runs/${r.body.run.run_id}`, { cookie: ck2.hiring_manager })).body.run;
    assert.equal(d.last_failure.code, 'NO_MODEL_CONFIGURED'); assert.match(d.last_failure.message, /HPG_OPENAI_MODEL/);
    assert.equal(app2.store.listStepResults(r.body.run.run_id, 1).length, 1);
  } finally { await app2.close(); }
});
