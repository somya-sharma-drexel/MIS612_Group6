// Authentication and server-side authorization relevant to Block 1 (Section 14A.2).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { makeApp, validRequest, PASSWORD } from './helpers.mjs';
import { hashPassword, verifyPassword } from '../server/auth/index.mjs';

test('anonymous callers are refused on every protected route; health and sign-in status are open', async () => {
  const app = await makeApp();
  try {
    assert.equal((await app.api('GET', '/api/health')).status, 200);
    assert.equal((await app.api('GET', '/api/auth/status')).body.user, null);
    for (const [m, p] of [['GET', '/api/runs'], ['POST', '/api/runs'], ['GET', '/api/runs/R-0001'], ['GET', '/api/runs/R-0001/log'], ['POST', '/api/runs/R-0001/next'], ['GET', '/api/kb'], ['GET', '/api/fixtures'], ['POST', '/api/intake/extract']]) {
      const r = await app.api(m, p, { body: m === 'POST' ? {} : undefined });
      assert.equal(r.status, 401, `${m} ${p}`); assert.equal(r.body.error.code, 'UNAUTHENTICATED');
    }
  } finally { await app.close(); }
});

test('passwords are salted scrypt hashes; each persona has its own salt; no plaintext stored', async () => {
  const h1 = hashPassword('abcdefgh'); const h2 = hashPassword('abcdefgh');
  assert.notEqual(h1, h2); assert.ok(verifyPassword('abcdefgh', h1) && !verifyPassword('abcdefgi', h1));
  const app = await makeApp();
  try {
    const rows = app.store.db.prepare('SELECT username, password_hash FROM users').all();
    assert.equal(rows.length, 5); assert.equal(new Set(rows.map((r) => r.password_hash)).size, 5);
    for (const r of rows) assert.ok(r.password_hash.startsWith('scrypt$') && !r.password_hash.includes(PASSWORD));
    assert.deepEqual(rows.map((r) => r.username), ['hiring_manager', 'run_owner', 'compensation_reviewer', 'compliance_reviewer', 'viewer']);
  } finally { await app.close(); }
});

test('login: bad credentials rejected, cookie is HttpOnly + SameSite, lockout after repeated failures', async () => {
  const app = await makeApp();
  try {
    const bad = await app.api('POST', '/api/auth/login', { body: { username: 'viewer', password: 'nope' } });
    assert.equal(bad.status, 401); assert.equal(bad.body.error.code, 'BAD_CREDENTIALS');
    assert.equal((await app.api('POST', '/api/auth/login', { body: { username: 'ghost', password: PASSWORD } })).status, 401);
    const ok = await app.api('POST', '/api/auth/login', { body: { username: 'viewer', password: PASSWORD } });
    assert.equal(ok.status, 200);
    const sc = ok.headers.get('set-cookie'); assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Strict/); assert.match(sc, /Path=\//);
    assert.ok(!ok.text.includes(PASSWORD)); assert.deepEqual(Object.keys(ok.body.user).sort(), ['display_name', 'role', 'username']);
    for (let i = 0; i < 5; i++) await app.api('POST', '/api/auth/login', { body: { username: 'compliance_reviewer', password: 'wrong' } });
    const locked = await app.api('POST', '/api/auth/login', { body: { username: 'compliance_reviewer', password: PASSWORD } });
    assert.equal(locked.status, 429); assert.equal(locked.body.error.code, 'LOCKED');
  } finally { await app.close(); }
});

test('logout invalidates the session server-side; expired sessions are refused', async () => {
  let now = Date.now();
  const app = await makeApp({ clock: () => new Date(now) });
  try {
    const cookie = await app.login('viewer');
    assert.equal((await app.api('GET', '/api/runs', { cookie })).status, 200);
    await app.api('POST', '/api/auth/logout', { cookie });
    assert.equal((await app.api('GET', '/api/runs', { cookie })).status, 401);
    const c2 = await app.login('viewer');
    now += 9 * 3600 * 1000;
    assert.equal((await app.api('GET', '/api/runs', { cookie: c2 })).status, 401);
  } finally { await app.close(); }
});

test('first-run setup: only when unconfigured and local; weak password refused; works once', async () => {
  const app = await makeApp({ password: '' });
  try {
    const st = (await app.api('GET', '/api/auth/status')).body; assert.equal(st.configured, false); assert.equal(st.first_run_setup_allowed, true);
    assert.equal((await app.api('POST', '/api/auth/login', { body: { username: 'viewer', password: '' } })).status, 401);
    assert.equal((await app.api('POST', '/api/auth/setup', { body: { password: 'short' } })).body.error.code, 'WEAK_PASSWORD');
    assert.equal((await app.api('POST', '/api/auth/setup', { body: { password: 'a-good-password' } })).status, 200);
    assert.equal((await app.api('POST', '/api/auth/setup', { body: { password: 'another-password' } })).status, 409);
    assert.equal((await app.api('POST', '/api/auth/login', { body: { username: 'viewer', password: 'a-good-password' } })).status, 200);
  } finally { await app.close(); }
  const remote = await makeApp({ password: '', overrides: { isLoopback: () => false } });
  try {
    assert.equal((await remote.api('POST', '/api/auth/setup', { body: { password: 'a-good-password' } })).status, 403);
    assert.equal((await remote.api('GET', '/api/auth/status')).body.first_run_setup_allowed, false);
  } finally { await remote.close(); }
});

test('identity comes from the session, never from client-supplied role/user fields', async () => {
  const app = await makeApp();
  try {
    const cookie = await app.login('viewer');
    const r = await app.api('POST', '/api/runs', { cookie, body: { request: validRequest(), created_by: 'run_owner', role: 'run_owner', user: 'run_owner' }, headers: { 'X-User': 'run_owner', 'X-Role': 'run_owner' } });
    assert.equal(r.body.run.created_by, 'viewer');
    const owner = await app.login('run_owner');
    assert.equal((await app.api('GET', `/api/runs/${r.body.run.run_id}`, { cookie: owner })).status, 404, 'header/body role claims did not grant visibility');
  } finally { await app.close(); }
});

test('run visibility is enforced server-side: submitter, routed role, run owner for failed/killed/awaiting', async () => {
  const app = await makeApp();
  try {
    const hm = await app.login('hiring_manager'); const comp = await app.login('compensation_reviewer'); const compl = await app.login('compliance_reviewer');
    const owner = await app.login('run_owner'); const viewer = await app.login('viewer');
    const r = await app.api('POST', '/api/runs', { cookie: hm, body: { request: validRequest() } });
    const id = r.body.run.run_id;
    for (const [who, name] of [[comp, 'comp'], [compl, 'compliance'], [owner, 'owner'], [viewer, 'viewer']]) {
      assert.equal((await app.api('GET', `/api/runs/${id}`, { cookie: who })).status, 404, `${name} GET`);
      assert.equal((await app.api('GET', `/api/runs/${id}/log`, { cookie: who })).status, 404, `${name} log`);
      assert.deepEqual((await app.api('GET', '/api/runs', { cookie: who })).body.runs, [], `${name} list`);
    }
    assert.equal((await app.api('GET', '/api/runs', { cookie: hm })).body.runs.length, 1);

    app.store.raiseFlag(id, { code: 'E1', raised_by_step: 2 }); // routed to hiring_manager + compensation_reviewer
    assert.equal((await app.api('GET', `/api/runs/${id}`, { cookie: comp })).status, 200);
    assert.equal((await app.api('GET', `/api/runs/${id}`, { cookie: compl })).status, 404);
    app.store.raiseFlag(id, { code: 'E5', raised_by_step: 4 });
    assert.equal((await app.api('GET', `/api/runs/${id}`, { cookie: compl })).status, 200);

    // routed-role visibility does not grant control
    assert.equal((await app.api('POST', `/api/runs/${id}/next`, { cookie: comp })).status, 403);
    assert.equal((await app.api('POST', `/api/runs/${id}/request`, { cookie: comp, body: { request: validRequest() } })).status, 403);

    const bad = await app.api('POST', '/api/runs', { cookie: hm, body: { request: { ...validRequest(), resume: 'x' } } });
    assert.equal(bad.body.run.status, 'killed');
    assert.equal((await app.api('GET', `/api/runs/${bad.body.run.run_id}`, { cookie: owner })).status, 200, 'run owner sees stopped items');
    assert.equal((await app.api('GET', `/api/runs/${bad.body.run.run_id}`, { cookie: viewer })).status, 404);
  } finally { await app.close(); }
});

test('provider settings: loopback open (classroom demo); remote requires a signed-in run owner', async () => {
  const remote = await makeApp({ overrides: { isLoopback: () => false } });
  try {
    assert.equal((await remote.api('GET', '/api/settings/provider')).status, 401);
    assert.equal((await remote.api('POST', '/api/settings/provider', { body: { provider: 'mock' } })).status, 401);
    const viewer = await remote.login('viewer');
    assert.equal((await remote.api('POST', '/api/settings/provider', { cookie: viewer, body: { provider: 'mock' } })).status, 403);
    const owner = await remote.login('run_owner');
    assert.equal((await remote.api('POST', '/api/settings/provider', { cookie: owner, body: { provider: 'mock' } })).status, 200);
  } finally { await remote.close(); }
});

test('CSRF/transport hygiene: cross-origin POST refused, non-JSON refused, oversized refused', async () => {
  const app = await makeApp();
  try {
    const cookie = await app.login('viewer');
    const x = await app.api('POST', '/api/runs', { cookie, body: { request: validRequest() }, headers: { Origin: 'http://evil.example' } });
    assert.equal(x.status, 403); assert.equal(x.body.error.code, 'BAD_ORIGIN');
    const t = await fetch(app.base + '/api/runs', { method: 'POST', headers: { 'Content-Type': 'text/plain', Cookie: cookie }, body: '{}' });
    assert.equal(t.status, 415);
    const big = await app.api('POST', '/api/runs', { cookie, raw: JSON.stringify({ request: { title: 'x'.repeat(70000) } }) });
    assert.equal(big.status, 413);
    assert.equal(app.store.listAllRuns().length, 0);
  } finally { await app.close(); }
});

test('static files: served with security headers; path traversal refused', async () => {
  const app = await makeApp();
  try {
    const home = await fetch(app.base + '/');
    assert.equal(home.status, 200); assert.match(home.headers.get('content-security-policy'), /default-src 'self'/); assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
    const get = (p) => new Promise((resolve) => http.get({ host: '127.0.0.1', port: new URL(app.base).port, path: p }, (res) => { res.resume(); resolve(res.statusCode); }));
    for (const p of ['/..%2f..%2fserver/index.mjs', '/%2e%2e/%2e%2e/package.json', '/..\\..\\package.json', '/../package.json']) assert.equal(await get(p), 404, p);
    assert.equal((await fetch(app.base + '/nope.txt')).status, 404);
  } finally { await app.close(); }
});
