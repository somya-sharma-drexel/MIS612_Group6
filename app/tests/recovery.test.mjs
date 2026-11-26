// Run Owner recovery (Section 14A.6): K1 restart, K4 continuation with a logged per-run cap, K2 terminal, kill retention.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, validRequest, sessions, startRun, runDetail } from './final-flow.mjs';

const ACTOR = { username: 'hiring_manager', role: 'hiring_manager' }; // the submitter; recovery is requested by the Run Owner over HTTP

async function k1App() {
  const app = await makeApp({ blocks: ['M1'] }); const ck = await sessions(app);
  const state = { defect: true };
  app.orchestrator.registerStep({
    step: 2, agent: 'FaultyStep2', instructionKb: 'KB-AGT-01-v1', kbRefs: ['KB-REQ-v1'], validateOutput: () => [],
    async run() { return { output: state.defect ? { pay: { value: 99, ref: 'S7' } } : { pay: { value: 99, ref: 'REQ.budget_max' } } }; },
  });
  return { app, ck, state };
}

test('K1 stop: restart is Run Owner only, needs a reason and an allowed step, clears the flag with a logged reason, reuses earlier results', async () => {
  const { app, ck, state } = await k1App();
  try {
    const { run } = app.orchestrator.createRun({ actor: ACTOR, request: validRequest(77) });
    await app.orchestrator.executeStep(run.run_id, 1, { actor: ACTOR });
    const killed = await app.orchestrator.executeStep(run.run_id, 2, { actor: ACTOR });
    const id = run.run_id;
    assert.equal(killed.run.status, 'killed'); assert.match(killed.run.kill_reason, /^K1:/);
    const k1 = app.store.listFlags(id).find((f) => f.code === 'K1'); assert.equal(k1.status, 'open');
    const post = (cookie, body) => app.api('POST', `/api/runs/${id}/restart`, { cookie, body });

    assert.equal((await post(ck.hiring_manager, { from_step: 2, reason: 'x' })).status, 403, 'the submitter can see the run but is not the Run Owner');
    assert.equal((await post(ck.viewer, { from_step: 2, reason: 'x' })).status, 404, 'a stranger cannot even see it');
    assert.equal((await post(ck.run_owner, { from_step: 2 })).body.error.code, 'REASON_REQUIRED');
    assert.equal((await post(ck.run_owner, { from_step: 2, reason: '   ' })).body.error.code, 'REASON_REQUIRED');
    for (const bad of [0, 3, 2.5, '2', null]) assert.equal((await post(ck.run_owner, { from_step: bad, reason: 'fixed' })).body.error.code, 'BAD_RESTART_STEP', String(bad));
    assert.equal((await app.api('POST', `/api/runs/${id}/continue`, { cookie: ck.run_owner, body: { token_cap: 700000, reason: 'x' } })).body.error.code, 'ILLEGAL_STATE', 'K1 is not a token-cap stop');
    assert.equal(app.store.getRun(id).status, 'killed', 'refused attempts change nothing');

    state.defect = false; // the underlying defect is fixed
    const ok = await post(ck.run_owner, { from_step: 2, reason: 'Defect in the Step 2 source mapping fixed.' });
    assert.equal(ok.status, 200); assert.equal(ok.body.run.status, 'running'); assert.equal(ok.body.run.current_step, 2); assert.equal(ok.body.run.kill_reason, null);
    const cleared = app.store.listFlags(id).find((f) => f.code === 'K1');
    assert.deepEqual([cleared.status, cleared.cleared_by, cleared.reason], ['cleared', 'run_owner', 'Defect in the Step 2 source mapping fixed.']);
    assert.equal(app.store.getCurrentResult(id, 1).status, 'passed', 'Step 1 result reused');
    assert.equal(app.store.getCurrentResult(id, 2), null, 'the killed result is superseded, not deleted');
    const rerun = await app.orchestrator.executeStep(id, 2, { actor: ACTOR });
    assert.equal(rerun.run.status, 'running'); assert.equal(rerun.run.current_step, 3);
    assert.deepEqual(app.store.listStepResults(id, 2).map((r) => r.status), ['killed', 'passed'], 'history preserved');
    const log = app.store.listLogs(id).find((l) => l.retrieved?.recovery === 'K1_RESTART');
    assert.equal(log.asked_by, 'run_owner'); assert.match(log.answer_summary, /Defect in the Step 2/);
    assert.equal((await post(ck.run_owner, { from_step: 2, reason: 'again' })).body.error.code, 'ILLEGAL_STATE', 'only a stopped run can be restarted');
  } finally { await app.close(); }
});

test('K1 restart from an earlier step re-runs from there and supersedes later results', async () => {
  const { app, ck, state } = await k1App();
  try {
    const { run } = app.orchestrator.createRun({ actor: ACTOR, request: validRequest(77) });
    await app.orchestrator.executeStep(run.run_id, 1, { actor: ACTOR });
    await app.orchestrator.executeStep(run.run_id, 2, { actor: ACTOR });
    const id = run.run_id; state.defect = false;
    const r = await app.api('POST', `/api/runs/${id}/restart`, { cookie: ck.run_owner, body: { from_step: 1, reason: 'Intake data re-validated.' } });
    assert.equal(r.status, 200); assert.equal(r.body.run.current_step, 1);
    assert.equal(app.store.getCurrentResult(id, 1), null);
    const again = await app.orchestrator.executeStep(id, 1, { actor: ACTOR });
    assert.equal(again.run.status, 'running'); assert.equal(again.run.current_step, 2);
    assert.deepEqual(app.store.listStepResults(id, 1).map((x) => x.attempt), [1, 2]);
  } finally { await app.close(); }
});

test('K2 is terminal and a K3 stop is not recoverable through restart/continue', async () => {
  const app = await makeApp({ blocks: ['M1'] }); const ck = await sessions(app);
  try {
    app.orchestrator.registerStep({
      step: 2, agent: 'ClearsFlags', instructionKb: 'KB-AGT-01-v1', kbRefs: ['KB-REQ-v1'], validateOutput: () => [],
      async run() { return { output: { ok: true }, flags_cleared: ['F1'] }; },
    });
    const { run } = app.orchestrator.createRun({ actor: ACTOR, request: validRequest(14) });
    await app.orchestrator.executeStep(run.run_id, 1, { actor: ACTOR });
    const k2 = await app.orchestrator.executeStep(run.run_id, 2, { actor: ACTOR });
    assert.match(k2.run.kill_reason, /^K2:/);
    const r = await app.api('POST', `/api/runs/${run.run_id}/restart`, { cookie: ck.run_owner, body: { from_step: 2, reason: 'trying' } });
    assert.equal(r.status, 409); assert.equal(r.body.error.code, 'K2_TERMINAL');
    assert.equal((await app.api('POST', `/api/runs/${run.run_id}/continue`, { cookie: ck.run_owner, body: { token_cap: 700000, reason: 'x' } })).body.error.code, 'ILLEGAL_STATE');
    assert.equal(app.store.getRun(run.run_id).status, 'killed');

    const bad = { ...validRequest(77), resume: 'file.pdf' };
    const k3 = (await app.api('POST', '/api/runs', { cookie: ck.hiring_manager, body: { request: bad } })).body.run;
    assert.match(k3.kill_reason, /^K3:/);
    assert.equal((await app.api('POST', `/api/runs/${k3.run_id}/restart`, { cookie: ck.run_owner, body: { from_step: 1, reason: 'x' } })).body.error.code, 'WRONG_RECOVERY');
  } finally { await app.close(); }
});

test('K4 stop at a low cap: Run Owner continues with a higher per-run cap within the configured maximum; everything is logged', async () => {
  const app = await makeApp({ overrides: { tokenCap: 3000, tokenCapMax: 40000 } }); const ck = await sessions(app);
  try {
    const id = await startRun(app, ck, validRequest(77), 'T1');
    let d = await runDetail(app, ck, id);
    assert.equal(d.run.status, 'killed'); assert.match(d.run.kill_reason, /^K4:/);
    assert.equal(d.run.token_cap, 3000); assert.equal(d.run.token_cap_max, 40000);
    assert.equal(d.flags.find((f) => f.code === 'K4').status, 'open');
    const stoppedAt = d.run.current_step; const tokensAtStop = d.run.token_total;
    const post = (cookie, body) => app.api('POST', `/api/runs/${id}/continue`, { cookie, body });

    assert.equal((await post(ck.hiring_manager, { token_cap: 20000, reason: 'x' })).status, 403, 'only the Run Owner');
    assert.equal((await post(ck.run_owner, { token_cap: 20000 })).body.error.code, 'REASON_REQUIRED');
    for (const bad of [3000, 2999, 40001, 12.5, '20000', null, -1]) assert.equal((await post(ck.run_owner, { token_cap: bad, reason: 'x' })).body.error.code, 'CAP_OUT_OF_RANGE', String(bad));
    assert.equal((await app.api('POST', `/api/runs/${id}/restart`, { cookie: ck.run_owner, body: { from_step: 1, reason: 'x' } })).body.error.code, 'WRONG_RECOVERY');
    assert.equal(app.store.getRun(id).status, 'killed');

    const ok = await post(ck.run_owner, { token_cap: 40000, reason: 'Budget approved for this classroom run.' });
    assert.equal(ok.status, 200); assert.equal(ok.body.run.status, 'running'); assert.equal(ok.body.run.token_cap, 40000);
    assert.equal(app.orchestrator.effectiveCap(id), 40000); assert.equal(app.config.tokenCap, 3000, 'the policy cap is unchanged');
    const k4 = app.store.listFlags(id).find((f) => f.code === 'K4');
    assert.deepEqual([k4.status, k4.cleared_by, k4.reason], ['cleared', 'run_owner', 'Budget approved for this classroom run.']);
    assert.deepEqual(app.store.listCapOverrides(id).map((o) => [o.token_cap, o.set_by]), [[40000, 'run_owner']]);
    assert.throws(() => app.store.db.exec('UPDATE run_cap_overrides SET token_cap = 1'), /APPEND_ONLY/);
    const log = app.store.listLogs(id).find((l) => l.retrieved?.recovery === 'K4_CONTINUE');
    assert.deepEqual([log.retrieved.previous_cap, log.retrieved.new_cap, log.retrieved.max, log.asked_by], [3000, 40000, 40000, 'run_owner']);
    assert.equal(ok.body.run.current_step, stoppedAt, 'resumes at the stopped step');
    assert.equal(ok.body.run.token_total, tokensAtStop, 'a continuation spends nothing by itself');
    assert.equal((await post(ck.run_owner, { token_cap: 30000, reason: 'again' })).body.error.code, 'ILLEGAL_STATE');

    for (let i = 0; i < 12; i++) { const n = await app.api('POST', `/api/runs/${id}/next`, { cookie: ck.hiring_manager }); if (n.status !== 200 || n.body.run.status !== 'running') break; }
    d = await runDetail(app, ck, id);
    assert.equal(d.run.status, 'awaiting_human', 'the run carries on to the human checkpoint under the raised cap');
  } finally { await app.close(); }
});

test('K4 after a finished step: the valid output is retained, the run stops before the next call, and continuation resumes at the next step', async () => {
  // probe the deterministic Mock usage per step to place the cap just under the cumulative total after Step 3
  const probe = await makeApp(); const pck = await sessions(probe); const cumulative = [];
  try {
    const { run } = probe.orchestrator.createRun({ actor: ACTOR, request: validRequest(77) });
    for (let s = 1; s <= 3; s++) { await probe.orchestrator.advance(run.run_id, ACTOR); cumulative[s] = probe.store.getRun(run.run_id).token_total; }
    void pck;
  } finally { await probe.close(); }
  const cap = cumulative[3] - 1;
  assert.ok(cap > cumulative[2], 'the pre-call guard must let Step 3 start');

  const app = await makeApp({ overrides: { tokenCap: cap, tokenCapMax: 60000 } }); const ck = await sessions(app);
  try {
    const id = await startRun(app, ck, validRequest(77), 'T1');
    const d = await runDetail(app, ck, id);
    assert.equal(d.run.status, 'killed'); assert.match(d.run.kill_reason, /^K4: Token cap reached after Step 3/); assert.match(d.run.kill_reason, /output was kept/);
    assert.equal(d.run.current_step, 4);
    assert.equal(app.store.getCurrentResult(id, 3).status, 'passed', 'the finished step stays accepted');
    assert.equal(app.store.listStepResults(id, 3).length, 1);
    assert.equal(app.providers.mock.calls.filter((c) => c.step === 4).length, 0, 'no further model call was made');
    assert.equal((await app.api('POST', `/api/runs/${id}/continue`, { cookie: ck.run_owner, body: { token_cap: 60000, reason: 'Continue after Step 3.' } })).status, 200);
    const n = await app.api('POST', `/api/runs/${id}/next`, { cookie: ck.hiring_manager });
    assert.equal(n.status, 200); assert.equal(n.body.run.current_step, 5, 'Step 4 ran next; Step 3 was not repeated');
    assert.equal(app.store.listStepResults(id, 3).length, 1);
  } finally { await app.close(); }
});

test('platform: usage ledger reconciles, policy cap default and ceiling come from configuration', async () => {
  const app = await makeApp(); const ck = await sessions(app);
  try {
    assert.equal(app.config.tokenCap, 500000); assert.equal(app.config.tokenCapMax, 750000);
    const id = await startRun(app, ck, validRequest(77), 'T1');
    const u = (await app.api('GET', `/api/runs/${id}/log`, { cookie: ck.run_owner })).body.usage;
    assert.equal(u.sum_matches_total, true); assert.equal(u.token_cap, 500000);
  } finally { await app.close(); }
});
