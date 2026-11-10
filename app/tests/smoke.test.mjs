import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, validRequest } from './helpers.mjs';

test('smoke: sign in, submit valid request, Step 1 passes and persists', async () => {
  const app = await makeApp();
  try {
    const cookie = await app.login('hiring_manager');
    const r = await app.api('POST', '/api/runs', { cookie, body: { request: validRequest() } });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.body.run.status, 'running');
    assert.equal(r.body.run.current_step, 2);
    assert.equal(r.body.steps[0].status, 'passed');
    assert.match(r.body.run.run_id, /^R-0001$/);
  } finally { await app.close(); }
});
