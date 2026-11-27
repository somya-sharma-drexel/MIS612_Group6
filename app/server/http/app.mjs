// HTTP layer (node:http, no framework). Every error is { error: { code, message } } - machine code plus a
// user-safe message (Section 8.4). Server-side authorization derives from the session only.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { OrchestratorError } from '../orchestrator/errors.mjs';
import { TransitionError, STEPS, REQUEST_FIELD_NAMES, ESCALATIONS } from '../../contracts/index.mjs';
import { listFixtures } from '../kb/fixtures.mjs';
import { extractFromText } from '../steps/step1/extract.mjs';
import { packageToPdf } from '../export/package-pdf.mjs';
import { createRedactor } from '../logging/redact.mjs';
import { awaitingFor, PAST_STATUSES } from './awaiting.mjs';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const MAX_BODY = 64 * 1024;
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

export function createApp(svc) {
  const { config, store, kb, providers, orchestrator, auth, logger, events } = svc;
  // Event sentences carry only names of people/roles/providers, ids and status words - never secrets or free text (see logging/events.mjs).
  const pname = (v) => (['mock', 'anthropic', 'openai'].includes(v) ? v : 'an unknown provider');
  const humanRole = (r) => String(r ?? '').replaceAll('_', ' ');

  // Defence in depth: a provider key (configured or pasted into request text and echoed by a posting) never leaves in an API
  // response or the PDF. Only provider keys and key-shaped strings are redacted, NOT the demo password (a common word would
  // otherwise corrupt legitimate text). '[REDACTED]' keeps JSON valid.
  const keyRedactor = createRedactor(() => [config.envKeys.anthropic, config.envKeys.openai, ...Object.values(providers.memory.keys)].filter((k) => typeof k === 'string' && k.length >= 8));
  const send = (res, status, body, headers = {}) => {
    const payload = keyRedactor.redactString(JSON.stringify(body));
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
    res.end(payload);
  };
  const fail = (status, code, message) => { throw new HttpError(status, code, message); };

  async function readJson(req) {
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) fail(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send application/json.');
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > MAX_BODY) fail(413, 'PAYLOAD_TOO_LARGE', 'Request body too large.'); chunks.push(c); }
    try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); return v; } catch { fail(400, 'BAD_JSON', 'Body is not valid JSON.'); }
  }

  // config.isLoopback is a test hook only (simulates remote callers); production uses the socket address.
  const isLoopback = (req) => (config.isLoopback ? config.isLoopback(req) : LOOPBACK.has(req.socket.remoteAddress));
  const userOf = (req) => auth.userFromToken(auth.tokenFromCookieHeader(req.headers.cookie));
  const requireUser = (req) => userOf(req) ?? fail(401, 'UNAUTHENTICATED', 'Sign in required.');

  const canAct = (user, run) => run.created_by === user.username || user.role === 'run_owner';
  const visibleRun = (user, id) => {
    const run = store.getRun(id);
    if (!run || !store.canView(user, run)) fail(404, 'RUN_NOT_FOUND', 'Run not found.'); // do not reveal existence
    return run;
  };

  // ---- presenters ----
  const summary = (r) => ({
    run_id: r.run_id, title: r.request?.title ?? null, location: r.request?.location ?? null, status: r.status, current_step: r.current_step,
    created_by: r.created_by, created_at: r.created_at, test_case_id: r.test_case_id, token_total: r.token_total, cost_usd: r.cost_usd,
    kill_reason: r.kill_reason, open_flags: store.listFlags(r.run_id).filter((f) => f.status === 'open').map((f) => f.code),
  });
  // Why a failed run failed (machine code + message from the last failed attempt), so the tracker can say so.
  const lastFailure = (r) => {
    const x = store.getLatestResult(r.run_id, r.current_step);
    return x?.status === 'failed' ? { step: x.step, code: x.output?.error_code ?? null, message: x.output?.message ?? null } : null;
  };
  // ---- Automatic run: keep advancing a run while it is 'running'; stop where a person is needed, on a failure/stop,
  // or when it completes. One driver per run (in this process); the orchestrator still does every write, one step at a time.
  const driving = new Set();
  function autoDrive(run_id, actor, first = null) {
    if (!config.autoRun || driving.has(run_id)) return false;
    driving.add(run_id);
    events.say(`Automatic run: ${run_id} will keep going on its own until a person is needed.`);
    (async () => {
      try {
        if (first) await first;
        for (let guard = 0; guard < 12; guard++) {
          const cur = store.getRun(run_id);
          if (!cur || cur.status !== 'running') break;
          await orchestrator.advance(run_id, actor);
        }
      } catch (e) {
        events.say(`Automatic run of ${run_id} stopped on an error (${e?.code ?? 'ERROR'}).`);
      } finally {
        driving.delete(run_id);
        const end = store.getRun(run_id);
        if (end) events.say(`Automatic run of ${run_id} paused: the run is ${end.status.replaceAll('_', ' ')} at step ${end.current_step}.`);
      }
    })();
    return true;
  }
  /** After any action that leaves a run 'running', hand it to the automatic driver (no-op when automatic run is off). */
  const kick = (run, actor) => { if (run?.status === 'running') autoDrive(run.run_id, actor); return run; };

  const detail = (r) => {
    const locked = new Set(store.lockedSteps(r.run_id));
    const allFlags = store.listFlags(r.run_id);
    // A step stored as 'escalated' finished its work and raised governed escalations. The stored status is append-only and
    // never rewritten; once every escalation it raised has been decided (cleared) it is DISPLAYED as passed.
    const displayStatus = (step, status) => {
      if (status !== 'escalated') return status;
      const raised = allFlags.filter((f) => f.raised_by_step === step && /^E[1-8]$/.test(f.code));
      return raised.length && raised.every((f) => f.status === 'cleared') ? 'passed' : status;
    };
    const steps = Object.entries(STEPS).map(([n, s]) => {
      const step = Number(n);
      const cur = store.getCurrentResult(r.run_id, step);
      const history = store.listStepResults(r.run_id, step);
      return {
        step, name: s.name, owner: s.owner, implemented: orchestrator.hasStep(step) || (step===9 && orchestrator.hasStep(8)),
        status: locked.has(step) ? 'running' : cur?.status ?? 'waiting',
        display_status: locked.has(step) ? 'running' : displayStatus(step, cur?.status ?? 'waiting'),
        attempts: history.length, current: cur ? { attempt: cur.attempt, revision: cur.revision, status: cur.status, output: cur.output, input_tokens: cur.input_tokens, output_tokens: cur.output_tokens, model_id: cur.model_id } : null,
      };
    });
    const flags = store.listFlags(r.run_id).map(flag => ({
      ...flag, decision_roles: ESCALATIONS[flag.code]?.decision_roles ?? [],
    }));
    return { run: { ...summary(r), request: r.request, prompt_versions: r.prompt_versions,
        token_cap: orchestrator.effectiveCap(r.run_id), token_cap_max: config.tokenCapMax, package_ready: store.getCurrentResult(r.run_id, 10)?.status === 'completed',
        last_failure: r.status === 'failed' ? lastFailure(r) : null, auto_running: driving.has(r.run_id), auto_enabled: !!config.autoRun },
      steps, flags, decisions: store.listDecisions(r.run_id) };
  };

  // ---- route table ----
  const routes = [];
  const route = (method, pattern, handler) => routes.push({ method, re: new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`), handler });

  route('GET', '/api/health', async () => ({ status: 200, body: { ok: true, version: config.appVersion, provider: providers.publicView().provider } }));

  // auth
  route('GET', '/api/auth/status', async (req) => ({ status: 200, body: { configured: auth.configured(), user: userOf(req), first_run_setup_allowed: !auth.configured() && isLoopback(req) } }));
  route('POST', '/api/auth/setup', async (req) => {
    if (!isLoopback(req)) { events.say('First-run password setup was refused: it is only allowed from this machine.'); fail(403, 'SETUP_LOCAL_ONLY', 'First-run setup is only available from the local machine.'); }
    const b = await readJson(req);
    try { auth.setupPassword(b.password); } catch (e) { events.say(`First-run password setup was refused (${e.code}).`); fail(e.code === 'ALREADY_CONFIGURED' ? 409 : 400, e.code, e.message); }
    events.say('Demo password was set (first-run setup, from this machine).');
    return { status: 200, body: { ok: true } };
  });
  route('POST', '/api/auth/login', async (req) => {
    const b = await readJson(req);
    // Only a real persona name is ever written down; anything else (a typo, or a password typed into the wrong box) is not.
    const known = typeof b.username === 'string' ? store.getUserByName(b.username) : null;
    const who = known ? known.username : 'an unknown user name';
    try {
      const { token, user, maxAgeSec } = auth.login(b.username, b.password);
      events.say(`Signed in: ${user.username} (${humanRole(user.role)}).`);
      return { status: 200, body: { user }, headers: { 'Set-Cookie': auth.cookieFor(token, maxAgeSec) } };
    } catch (e) {
      events.say(e.code === 'LOCKED' ? `Account ${who} is temporarily locked after repeated failed sign-ins.` : `Sign-in failed for ${who}: wrong password or unknown user.`);
      fail(e.code === 'LOCKED' ? 429 : 401, e.code ?? 'LOGIN_FAILED', e.message);
    }
  });
  route('POST', '/api/auth/logout', async (req) => { const who = userOf(req); auth.logout(auth.tokenFromCookieHeader(req.headers.cookie)); if (who) events.say(`Signed out: ${who.username}.`); return { status: 200, body: { ok: true }, headers: { 'Set-Cookie': auth.clearCookie() } }; });
  route('GET', '/api/auth/personas', async () => ({ status: 200, body: { personas: store.listUsers().map(({ username, display_name, role }) => ({ username, display_name, role })) } }));

  // provider settings (sign-in screen, classroom/local demo). Never returns a key.
  const settingsGate = (req) => { if (!isLoopback(req)) { const u = requireUser(req); if (u.role !== 'run_owner') fail(403, 'FORBIDDEN', 'Only the run owner may change provider settings remotely.'); } };
  route('GET', '/api/settings/provider', async (req) => { if (!isLoopback(req)) requireUser(req); return { status: 200, body: providers.publicView() }; });
  route('POST', '/api/settings/provider', async (req) => {
    settingsGate(req);
    const b = await readJson(req);
    try {
      if (b.provider !== undefined) { providers.setProvider(b.provider); events.say(`AI provider changed to ${pname(b.provider)}.`); }
      if (b.api_key !== undefined && b.key_for) { providers.setKey(b.key_for, b.api_key); events.say(`API key for ${pname(b.key_for)} saved successfully (memory only; it is never shown or stored).`); }
      if (b.clear_key_for) { providers.clearKey(b.clear_key_for); events.say(`API key for ${pname(b.clear_key_for)} cleared.`); }
    } catch (e) {
      events.say(e.code === 'BAD_KEY' ? `API key for ${pname(b.key_for)} was rejected as too short or invalid; nothing was saved.` : `Provider settings change was refused (${e.code ?? 'BAD_SETTINGS'}).`);
      fail(400, e.code ?? 'BAD_SETTINGS', e.message);
    }
    return { status: 200, body: providers.publicView() };
  });

  // knowledge base (read-only: GET only; any other method on /api/kb* -> 405)
  route('GET', '/api/kb', async (req) => { requireUser(req); return { status: 200, body: { artifacts: kb.list() } }; });
  route('GET', '/api/kb/:id', async (req, m) => { requireUser(req); try { return { status: 200, body: kb.get(m.id) }; } catch { fail(404, 'KB_NOT_FOUND', 'Knowledge-base artifact not found.'); } });

  // fixtures + intake assistance
  route('GET', '/api/fixtures', async (req) => { requireUser(req); return { status: 200, body: { fixtures: listFixtures(kb) } }; });
  route('POST', '/api/intake/extract', async (req) => {
    const user = requireUser(req);
    const b = await readJson(req);
    if (typeof b.text !== 'string' || !b.text.trim()) fail(400, 'BAD_REQUEST', 'text is required.');
    if (b.text.length > 8000) fail(413, 'PAYLOAD_TOO_LARGE', 'Description is too long.');
    const r = extractFromText(b.text, REQUEST_FIELD_NAMES);
    store.logExtraction({ user_name: user.username, method: 'deterministic_basic', input_chars: b.text.length, screened_out: r.screened_out });
    events.say(`Plain-English prefill used by ${user.username}: ${r.screened_out ? 'screened out (it looked like it was about an individual person)' : `${Object.keys(r.prefill).length} field(s) filled`}.`);
    if (r.screened_out) fail(422, 'SCOPE_VIOLATION', 'This text appears to concern an individual candidate. This tool plans the hiring process only and cannot evaluate people; no extraction was performed.');
    return { status: 200, body: { method: 'deterministic_basic', prefill: r.prefill, unfilled: r.unfilled, note: 'Prefill only. Nothing was submitted and no missing value was guessed.' } };
  });

  // runs
  route('POST', '/api/runs', async (req) => {
    const user = requireUser(req);
    const b = await readJson(req);
    if (b === null || typeof b !== 'object' || Array.isArray(b) || b.request === null || typeof b.request !== 'object' || Array.isArray(b.request)) fail(400, 'BAD_REQUEST', 'Body must be { request: {...} }.');
    if (b.test_case_id !== undefined && b.test_case_id !== null && !/^[TG][1-5]$/.test(String(b.test_case_id))) fail(400, 'BAD_TEST_CASE', 'test_case_id must be T1-T5 (or G1-G5).');
    const key = req.headers['idempotency-key'] ? String(req.headers['idempotency-key']).slice(0, 100) : null;
    const { run, replayed } = orchestrator.createRun({ actor: user, request: b.request, test_case_id: b.test_case_id ?? null, idempotencyKey: key });
    if (replayed) return { status: 200, body: { ...detail(run), replayed: true } };
    const out = await orchestrator.executeStep(run.run_id, 1, { actor: user });
    kick(out.run, user);
    return { status: 201, body: { ...detail(store.getRun(run.run_id)), replayed: false } };
  });
  // Past Runs = ended runs only (?scope=past): completed, failed, stopped or returned. Default stays every visible run.
  route('GET', '/api/runs', async (req) => {
    const u = requireUser(req);
    const past = new URL(req.url, 'http://localhost').searchParams.get('scope') === 'past';
    const runs = store.listRunsVisibleTo(u).filter((r) => !past || PAST_STATUSES.includes(r.status));
    return { status: 200, body: { runs: runs.map(summary) } };
  });
  // Home page: what this persona must decide or act on (must be registered before the :id route).
  route('GET', '/api/runs/awaiting-me', async (req) => {
    const u = requireUser(req);
    return { status: 200, body: { runs: awaitingFor(store, u).map(({ run, needs }) => ({ ...summary(run), needs })) } };
  });
  route('GET', '/api/runs/:id', async (req, m) => { const u = requireUser(req); return { status: 200, body: detail(visibleRun(u, m.id)) }; });
  route('GET', '/api/runs/:id/log', async (req, m) => {
    const u = requireUser(req); const r = visibleRun(u, m.id);
    const results = store.listStepResults(r.run_id);
    return { status: 200, body: {
      run: summary(r), log_entries: store.listLogs(r.run_id), sources: store.listSources(r.run_id), calculations: store.listCalculations(r.run_id), flags: store.listFlags(r.run_id),
      decisions: store.listDecisions(r.run_id), human_edits: store.listHumanEdits(r.run_id),
      usage: { token_total: r.token_total, cost_usd: r.cost_usd, token_cap: orchestrator.effectiveCap(r.run_id), per_attempt: results.map((x) => ({ step: x.step, attempt: x.attempt, status: x.status, input_tokens: x.input_tokens, output_tokens: x.output_tokens, model_id: x.model_id })),
        sum_matches_total: results.reduce((s, x) => s + x.input_tokens + x.output_tokens, 0) === r.token_total },
    } };
  });
  route('POST', '/api/runs/:id/request', async (req, m) => {
    const u = requireUser(req); const r = visibleRun(u, m.id);
    if (!canAct(u, r)) fail(403, 'FORBIDDEN', 'Only the submitter or the run owner can edit this request.');
    const b = await readJson(req);
    if (b === null || typeof b.request !== 'object' || Array.isArray(b.request) || b.request === null) fail(400, 'BAD_REQUEST', 'Body must be { request: {...} }.');
    const out = await orchestrator.resubmit(r.run_id, b.request, u);
    kick(out.run, u);
    return { status: 200, body: detail(store.getRun(r.run_id)) };
  });
  route('POST', '/api/runs/:id/next', async (req, m) => {
    const u = requireUser(req); const r = visibleRun(u, m.id);
    if (!canAct(u, r)) fail(403, 'FORBIDDEN', 'Only the submitter or the run owner can advance this run.');
    // Automatic mode: this is only the "resume" fallback (e.g. after a server restart); the driver runs the rest.
    if (config.autoRun) {
      if (r.status !== 'running') await orchestrator.advance(r.run_id, u); // throws the proper error for a run that cannot advance
      else autoDrive(r.run_id, u);
      return { status: 200, body: { ...detail(store.getRun(r.run_id)), replayed: false } };
    }
    const out = await orchestrator.advance(r.run_id, u);
    return { status: 200, body: { ...detail(out.run), replayed: out.replayed } };
  });
  route('POST', '/api/runs/:id/retry', async (req, m) => {
    const u = requireUser(req); const r = visibleRun(u, m.id);
    if (!canAct(u, r)) fail(403, 'FORBIDDEN', 'Only the submitter or the run owner can retry this run.');
    if (config.autoRun && r.status === 'failed') {
      // Start the retry and return at once; the driver waits for it, then carries on with the later steps.
      const first = orchestrator.retryFailed(r.run_id, u);
      first.catch(() => {}); // a failure is recorded on the run; the driver reports it
      if (store.getRun(r.run_id).status === 'running' && autoDrive(r.run_id, u, first)) return { status: 200, body: detail(store.getRun(r.run_id)) };
      await first;
      return { status: 200, body: detail(store.getRun(r.run_id)) };
    }
    const out = await orchestrator.retryFailed(r.run_id, u);
    return { status: 200, body: detail(out.run) };
  });

  // Member 3 Step 9 routes: only the authenticated session role may decide a routed escalation.
  route('POST', '/api/runs/:id/decisions', async(req,m)=>{
    const u=requireUser(req);const r=visibleRun(u,m.id);
    const body=await readJson(req);
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'BAD_REQUEST', 'Send a decision object.');
    const out=orchestrator.decideHuman(r.run_id,u,body);
    kick(store.getRun(r.run_id),u);
    return {status:200,body:{...detail(store.getRun(r.run_id)),decisions:out.decisions}};
  });
  route('POST', '/api/runs/:id/signoff', async(req,m)=>{
    const u=requireUser(req);const r=visibleRun(u,m.id);
    const body=await readJson(req);
    const out=orchestrator.signOffHuman(r.run_id,u,body?.reason);
    kick(store.getRun(r.run_id),u);
    return {status:200,body:detail(store.getRun(r.run_id))};
  });

  route('POST', '/api/runs/:id/k3-review', async (req, m) => {
    const user = requireUser(req);
    const run = visibleRun(user, m.id);
    const body = await readJson(req);
    const updated = orchestrator.reviewCandidateStop(run.run_id, user, body ?? {});
    kick(store.getRun(run.run_id), user);
    return { status: 200, body: detail(store.getRun(run.run_id)) };
  });

  // ---- Step 10: final package (Section 13 Final Package page, FR-12) ----
  const completedPackage = (r) => {
    const result = store.getCurrentResult(r.run_id, 10);
    if (!result || result.status !== 'completed') fail(404, 'PACKAGE_NOT_READY', 'The final package has not been assembled for this run yet.');
    return result;
  };
  route('GET', '/api/runs/:id/package', async (req, m) => {
    const u = requireUser(req); const r = visibleRun(u, m.id);
    const result = completedPackage(r);
    return { status: 200, body: { run: summary(r), package: result.output, assembled_at: result.finished_at, integrity: orchestrator.verifyPackage(r.run_id) } };
  });
  route('GET', '/api/runs/:id/package.pdf', async (req, m) => {
    const u = requireUser(req); const r = visibleRun(u, m.id);
    const result = completedPackage(r);
    const integrity = orchestrator.verifyPackage(r.run_id);
    if (!integrity?.verified) fail(409, 'PACKAGE_STALE', 'The stored package no longer matches the stored data it was built from, so no PDF was produced.');
    const raw = packageToPdf(JSON.parse(keyRedactor.redactString(JSON.stringify(result.output))), { integrity });
    events.say(`Final package PDF for ${r.run_id} was downloaded by ${u.username}.`);
    return { status: 200, raw, headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="hiring-plan-${r.run_id}.pdf"` } };
  });

  // ---- Run Owner recovery (Section 14A.6): server-side role check lives in the orchestrator ----
  route('POST', '/api/runs/:id/restart', async (req, m) => {
    const u = requireUser(req); const r = visibleRun(u, m.id);
    const b = await readJson(req);
    orchestrator.restartAfterKill(r.run_id, u, { from_step: b?.from_step, reason: b?.reason });
    kick(store.getRun(r.run_id), u);
    return { status: 200, body: detail(store.getRun(r.run_id)) };
  });
  route('POST', '/api/runs/:id/continue', async (req, m) => {
    const u = requireUser(req); const r = visibleRun(u, m.id);
    const b = await readJson(req);
    orchestrator.continueAfterCap(r.run_id, u, { token_cap: b?.token_cap, reason: b?.reason });
    kick(store.getRun(r.run_id), u);
    return { status: 200, body: detail(store.getRun(r.run_id)) };
  });

  // ---- dispatcher ----
  function serveStatic(req, res, pathname) {
    const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
    const file = path.resolve(config.publicDir, rel);
    if (!file.startsWith(path.resolve(config.publicDir) + path.sep)) return send(res, 404, { error: { code: 'NOT_FOUND', message: 'Not found.' } });
    fs.readFile(file, (err, data) => {
      if (err) return send(res, 404, { error: { code: 'NOT_FOUND', message: 'Not found.' } });
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer',
      });
      res.end(data);
    });
  }

  const server = http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    try {
      if (!pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') fail(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.');
        return serveStatic(req, res, pathname);
      }
      if (/^\/api\/kb(\/|$)/.test(pathname) && req.method !== 'GET') { res.setHeader('Allow', 'GET'); fail(405, 'KB_READ_ONLY', 'Knowledge-base artifacts are read-only at runtime.'); }
      if (req.method !== 'GET') {
        const origin = req.headers.origin;
        if (origin && new URL(origin).host !== req.headers.host) fail(403, 'BAD_ORIGIN', 'Cross-origin request refused.');
      }
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = r.re.exec(pathname);
        if (!m) continue;
        const out = await r.handler(req, m.groups ?? {});
        if (out.raw) { // binary download (PDF)
          res.writeHead(out.status, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Length': out.raw.length, ...out.headers });
          return res.end(out.raw);
        }
        return send(res, out.status, out.body, out.headers);
      }
      const known = routes.some((r) => r.re.test(pathname));
      fail(known ? 405 : 404, known ? 'METHOD_NOT_ALLOWED' : 'NOT_FOUND', known ? 'Method not allowed.' : 'Not found.');
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { error: { code: e.code, message: e.message } });
      if (e instanceof OrchestratorError) return send(res, e.httpStatus, { error: { code: e.code, message: e.message }, ...(e.run ? { run: summary(e.run) } : {}) });
      if (e instanceof TransitionError) return send(res, 409, { error: { code: e.code, message: 'That action is not allowed in the run\'s current state.' } });
      logger.error('Unhandled request error', { path: pathname, name: e?.name, message: e?.message });
      return send(res, 500, { error: { code: 'INTERNAL_ERROR', message: 'Unexpected server error.' } });
    }
  });
  return server;
}
