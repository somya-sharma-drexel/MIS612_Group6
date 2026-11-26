// Secrets: never logged, never returned to the browser, never persisted; Mock mode needs no key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, validRequest } from './helpers.mjs';
import { createRedactor } from '../server/logging/redact.mjs';
import { createLogger } from '../server/logging/index.mjs';
import { startFakeVendor, claudeError } from './fake-vendor.mjs';

const KEY = 'sk-ant-api03-ZZZZ1234567890abcdefSECRET';

test('redactor removes known secrets, key-shaped strings, bearer tokens and secret-named fields', () => {
  const { redactString, redactDeep } = createRedactor(() => ['hunter2-secret']);
  assert.equal(redactString('x hunter2-secret y'), 'x [REDACTED] y');
  assert.ok(!redactString(`k=${KEY}`).includes('ZZZZ'));
  assert.ok(!redactString('Authorization: Bearer abcdefghijklmnop123456').includes('abcdefghijklmnop'));
  const d = redactDeep({ api_key: 'abc', nested: { password: 'p', ok: 'fine', list: [{ token: 't' }] } });
  assert.deepEqual(d, { api_key: '[REDACTED]', nested: { password: '[REDACTED]', ok: 'fine', list: [{ token: '[REDACTED]' }] } });
});

test('console logger never emits a configured secret', () => {
  const lines = [];
  const log = createLogger({ getSecrets: () => ['topsecretvalue'], sink: { log: (l) => lines.push(l), error: (l) => lines.push(l) }, silent: false });
  log.info('using topsecretvalue now', { api_key: 'topsecretvalue', note: `x ${KEY}` });
  log.error('boom topsecretvalue');
  assert.ok(lines.length === 2 && lines.every((l) => !l.includes('topsecretvalue') && !l.includes('ZZZZ')));
});

const allText = (app) => {
  const tables = app.store.db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all().map((t) => t.name);
  return tables.map((t) => JSON.stringify(app.store.db.prepare(`SELECT * FROM ${t}`).all())).join('\n');
};

test('a provider key (UI-entered or environment) never appears in responses, the database or logs', async () => {
  const ENVKEY = 'sk-openai-ENVKEY1234567890abcdefXYZ';
  const app = await makeApp({ overrides: { envKeys: { anthropic: '', openai: ENVKEY } } });
  try {
    const cookie = await app.login('run_owner');
    const seen = [];
    const set = await app.api('POST', '/api/settings/provider', { cookie, body: { key_for: 'anthropic', api_key: KEY } });
    seen.push(set.text);
    assert.equal(set.body.keys.anthropic.configured, true); assert.equal(set.body.keys.anthropic.source, 'memory'); assert.equal(set.body.keys.openai.source, 'environment');
    seen.push((await app.api('GET', '/api/settings/provider', { cookie })).text);
    seen.push((await app.api('GET', '/api/auth/status', { cookie })).text);
    const run = await app.api('POST', '/api/runs', { cookie, body: { request: { ...validRequest(), reason_for_hire: `my key is ${KEY} please use it` } } });
    seen.push(run.text);
    seen.push((await app.api('GET', `/api/runs/${run.body.run.run_id}/log`, { cookie })).text);
    seen.push((await app.api('GET', '/api/runs', { cookie })).text);
    app.audit.entry({ run_id: run.body.run_id ?? run.body.run.run_id, step: 1, agent: 'test', answer_summary: `leak ${KEY} and ${ENVKEY}`, retrieved: { api_key: KEY, note: ENVKEY } });
    const logText = JSON.stringify(app.store.listLogs(run.body.run.run_id));
    for (const t of [...seen.slice(0, 3), logText]) assert.ok(!t.includes('ZZZZ1234567890') && !t.includes('ENVKEY1234567890'), 'secret leaked');
    // The request text the user typed is user data; the audit/log sink must still redact key-shaped strings it writes itself.
    assert.ok(!logText.includes('ZZZZ1234567890'));
    const db = allText(app);
    assert.ok(!db.includes('ENVKEY1234567890'));
    assert.ok(!app.store.db.prepare('SELECT * FROM app_settings').all().some((r) => JSON.stringify(r).includes('ZZZZ')), 'keys are memory-only, never stored in app_settings');
    const clear = await app.api('POST', '/api/settings/provider', { cookie, body: { clear_key_for: 'anthropic' } });
    assert.equal(clear.body.keys.anthropic.configured, false);
  } finally { await app.close(); }
});

test('settings validation: unknown provider and short keys are refused', async () => {
  const app = await makeApp();
  try {
    const cookie = await app.login('run_owner');
    assert.equal((await app.api('POST', '/api/settings/provider', { cookie, body: { provider: 'skynet' } })).body.error.code, 'BAD_PROVIDER');
    assert.equal((await app.api('POST', '/api/settings/provider', { cookie, body: { key_for: 'openai', api_key: 'x' } })).body.error.code, 'BAD_KEY');
    assert.equal((await app.api('POST', '/api/settings/provider', { cookie, body: { key_for: 'mock', api_key: 'abcdefghij' } })).status, 400);
  } finally { await app.close(); }
});

test('Mock mode works with no provider key anywhere in the environment', async () => {
  const app = await makeApp({ overrides: { envKeys: { anthropic: '', openai: '' } } });
  try {
    const cookie = await app.login('viewer');
    const view = (await app.api('GET', '/api/settings/provider', { cookie })).body;
    assert.equal(view.provider, 'mock'); assert.equal(view.keys.anthropic.configured, false); assert.equal(view.keys.openai.configured, false);
    const r = await app.api('POST', '/api/runs', { cookie, body: { request: validRequest() } });
    assert.equal(r.body.run.status, 'running'); assert.equal(r.body.steps[0].current.model_id, 'mock-1');
  } finally { await app.close(); }
});

test('real-provider adapters: implemented but UNVERIFIED, no key = one clear failed attempt, a rejected key never leaks, nothing reaches the internet', async () => {
  const vendor = await startFakeVendor(() => claudeError(401, 'authentication_error', 'invalid x-api-key'));
  const app = await makeApp({ overrides: { anthropicBaseUrl: vendor.url } });
  try {
    const cookie = await app.login('run_owner');
    const view = (await app.api('GET', '/api/settings/provider', { cookie })).body;
    assert.deepEqual(view.providers.map((p) => [p.name, p.implemented, p.verified]), [['mock', true, true], ['anthropic', true, false], ['openai', true, false]], 'live adapters exist but are never marked verified');
    await app.api('POST', '/api/settings/provider', { cookie, body: { provider: 'anthropic' } });
    const noKey = await app.api('POST', '/api/runs', { cookie, body: { request: validRequest() } });
    assert.equal(noKey.status, 502);
    assert.equal(app.store.listStepResults(noKey.body.run.run_id, 1).length, 1, 'non-retryable: one attempt');
    assert.equal(app.store.listStepResults(noKey.body.run.run_id, 1)[0].output.error_code, 'NO_API_KEY');
    assert.equal(vendor.requests.length, 0, 'no request is sent without a key');
    const shown = (await app.api('GET', `/api/runs/${noKey.body.run.run_id}`, { cookie })).body.run;
    assert.deepEqual([shown.status, shown.last_failure.step, shown.last_failure.code], ['failed', 1, 'NO_API_KEY'], 'the tracker is told why the run failed');
    assert.match(shown.last_failure.message, /anthropic/i);
    await app.api('POST', '/api/settings/provider', { cookie, body: { key_for: 'anthropic', api_key: KEY } });
    const withKey = await app.api('POST', '/api/runs', { cookie, body: { request: validRequest() } });
    assert.equal(withKey.status, 502);
    assert.equal(app.store.listStepResults(withKey.body.run.run_id, 1)[0].output.error_code, 'PROVIDER_AUTH_FAILED', 'a rejected key is a clear, non-retried failure');
    assert.equal(vendor.requests.length, 1);
    assert.equal(vendor.requests[0].headers['x-api-key'], KEY, 'the key goes to the vendor and nowhere else');
    const leaks = [JSON.stringify(app.store.listStepResults(withKey.body.run.run_id)), JSON.stringify(app.store.listLogs(withKey.body.run.run_id)), withKey.text];
    for (const l of leaks) assert.ok(!l.includes('ZZZZ'), 'no key in the run record, audit log or response');
    await app.api('POST', '/api/settings/provider', { cookie, body: { provider: 'mock' } });
  } finally { await app.close(); await vendor.close(); }
});

test('test safety: by default the app under test points both vendors at a closed loopback port, so no test can reach the internet', async () => {
  const app = await makeApp();
  try {
    for (const u of [app.config.anthropicBaseUrl, app.config.openaiBaseUrl]) assert.match(u, /^http:\/\/127\.0\.0\.1:\d+$/, u);
  } finally { await app.close(); }
});

test('mock provider is deterministic', async () => {
  const app = await makeApp();
  try {
    const cookie = await app.login('viewer');
    const req = validRequest(77);
    const a = await app.api('POST', '/api/runs', { cookie, body: { request: req } });
    const b = await app.api('POST', '/api/runs', { cookie, body: { request: req } });
    assert.deepEqual(a.body.steps[0].current.output, b.body.steps[0].current.output);
    assert.equal(a.body.run.token_total, b.body.run.token_total);
  } finally { await app.close(); }
});
