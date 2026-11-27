// Automatic run: after a request is submitted the server runs the steps itself and stops only where a person is needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, sessions, fixtureRequest, runDetail, approveOpenEscalations, signOff } from './final-flow.mjs';

const until = async (fn, ms = 20000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out waiting'); await new Promise((r) => setTimeout(r, 25)); }
};

test('automatic run: submit once -> Steps 1-8 run by themselves and stop at the human checkpoint; sign-off then assembles the package by itself', async () => {
  const app = await makeApp({ overrides: { autoRun: true } }); const ck = await sessions(app);
  try {
    const sub = await app.api('POST', '/api/runs', { cookie: ck.hiring_manager, body: { request: await fixtureRequest(app, ck, 'T1'), test_case_id: 'T1' } });
    assert.equal(sub.status, 201); const id = sub.body.run.run_id;
    assert.equal(sub.body.run.auto_enabled, true);

    const d = await until(async () => { const x = await runDetail(app, ck, id); return x.run.status === 'awaiting_human' && !x.run.auto_running ? x : null; });
    assert.deepEqual(d.steps.slice(0, 8).map((s) => s.current !== null), Array(8).fill(true), 'Steps 1-8 all ran with no further clicks');
    assert.equal(d.steps[8].current, null, 'Step 9 is human-only: nothing was decided for anyone');
    assert.equal(d.steps[9].current, null, 'Step 10 waits for sign-off');

    // the fallback button must not run anything twice while/after the driver worked
    const before = app.providers.mock.calls.length;
    const nx = await app.api('POST', `/api/runs/${id}/next`, { cookie: ck.hiring_manager });
    assert.notEqual(nx.status, 500);
    assert.equal(app.providers.mock.calls.length, before, 'an awaiting-human run is not advanced by "resume"');

    await approveOpenEscalations(app, ck, id);
    assert.equal((await runDetail(app, ck, id)).run.status, 'awaiting_human', 'deciding escalations alone does not finish the run');
    const so = await signOff(app, ck, id); assert.equal(so.status, 200);
    const done = await until(async () => { const x = await runDetail(app, ck, id); return x.run.status === 'completed' && !x.run.auto_running ? x : null; });
    assert.equal(done.run.package_ready, true);

    const perStep = {};
    for (const c of app.providers.mock.calls) perStep[c.step] = (perStep[c.step] ?? 0) + 1;
    for (const [step, n] of Object.entries(perStep)) assert.equal(n, 1, `step ${step} was executed exactly once (no double execution)`);
    const pkg = await app.api('GET', `/api/runs/${id}/package`, { cookie: ck.run_owner });
    assert.deepEqual(pkg.body.integrity, { verified: true, errors: [] });
  } finally { await app.close(); }
});

test('manual mode (the default for library/test use) still waits for each step', async () => {
  const app = await makeApp(); const ck = await sessions(app);
  try {
    const sub = await app.api('POST', '/api/runs', { cookie: ck.hiring_manager, body: { request: await fixtureRequest(app, ck, 'T1'), test_case_id: 'T1' } });
    assert.equal(sub.body.run.auto_enabled, false); assert.equal(sub.body.run.status, 'running'); assert.equal(sub.body.run.current_step, 2);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal((await runDetail(app, ck, sub.body.run.run_id, 'hiring_manager')).run.current_step, 2);
  } finally { await app.close(); }
});
