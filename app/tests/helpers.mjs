// Test harness: boots the real app (in-memory DB, mock provider) on an ephemeral loopback port.
import { loadConfig } from '../server/config/index.mjs';
import { createServices } from '../server/bootstrap.mjs';
import { createApp } from '../server/http/app.mjs';

process.env.HPG_LOG = 'silent';
export const PASSWORD = 'correct-horse-9';

// `events` (optional): { sink, file } captures the plain-language event sentences; without it HPG_LOG=silent keeps them mute.
export async function makeApp({ password = PASSWORD, overrides = {}, clock, blocks, events } = {}) {
  // Safety: both vendors default to a closed loopback port so no test can ever reach the real internet; tests that need a vendor pass a fake server URL.
  const config = loadConfig({}, { dbFile: ':memory:', demoPassword: password, anthropicBaseUrl: 'http://127.0.0.1:9', openaiBaseUrl: 'http://127.0.0.1:9', ...overrides });
  const svc = createServices(config, { clock, ...(blocks ? { blocks } : {}), ...(events ? { events } : {}) });
  const server = createApp(svc);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  async function api(method, path, { body, cookie, headers = {}, raw } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body !== undefined || raw ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
    });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { /* non-JSON */ }
    return { status: res.status, body: json, text, headers: res.headers };
  }
  async function login(username, pw = password) {
    const r = await api('POST', '/api/auth/login', { body: { username, password: pw } });
    if (r.status !== 200) throw new Error(`login failed ${r.status} ${r.text}`);
    return r.headers.get('set-cookie').split(';')[0];
  }
  return { ...svc, server, base, api, login, async close() { await new Promise((r) => server.close(r)); server.closeAllConnections?.(); svc.store.close(); } };
}

export function fixtureRequest(app, id) { return app.kb.get('KB-TEST-v1') && null; }

/** Valid request for tests; start date `days` from today (UTC). */
export function validRequest(days = 77, over = {}) {
  const d = new Date(); d.setUTCDate(d.getUTCDate() + days);
  return {
    title: 'Marketing Analyst', level: 'Mid-level', department: 'Marketing', location: { city: 'Charlotte', state: 'NC' }, work_mode: 'hybrid',
    required_skills: ['SQL'], preferred_skills: [], budget_min: 68000, budget_max: 82000, requested_start_date: d.toISOString().slice(0, 10), headcount: 1,
    reason_for_hire: 'Fictional growth hire.', ...over,
  };
}
