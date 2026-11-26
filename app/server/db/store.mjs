// The single persistence layer. Only the orchestrator, auth and HTTP layers import this module; step modules and
// providers must not (enforced by tests/architecture.test.mjs). Agents return JSON only (Section 21.9).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { migrate } from './schema.mjs';
import { formatRunId, utcNow } from '../../contracts/index.mjs';

const j = (v) => (v === undefined ? null : JSON.stringify(v));
const parse = (s) => (s == null ? null : JSON.parse(s));

export class Store {
  constructor(file = ':memory:') {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    if (file !== ':memory:') this.db.exec('PRAGMA journal_mode = WAL');
    migrate(this.db);
    this._depth = 0;
    this.clearStaleLocks(); // locks cannot survive a process restart
  }

  close() { this.db.close(); }

  /** Atomic unit of work. Re-entrant. */
  tx(fn) {
    if (this._depth > 0) return fn();
    this.db.exec('BEGIN IMMEDIATE');
    this._depth++;
    try {
      const r = fn();
      this.db.exec('COMMIT');
      return r;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    } finally {
      this._depth--;
    }
  }

  // ---- runs ----
  createRun({ created_by, request, test_case_id = null, prompt_versions = {} }) {
    return this.tx(() => {
      const row = this.db.prepare(`SELECT COALESCE(MAX(CAST(SUBSTR(run_id, 3) AS INTEGER)), 0) + 1 AS n FROM runs`).get();
      const run_id = formatRunId(row.n);
      this.db.prepare(
        `INSERT INTO runs (run_id, created_at, created_by, request_json, test_case_id, status, current_step, prompt_versions_json)
         VALUES (?, ?, ?, ?, ?, 'created', 1, ?)`,
      ).run(run_id, utcNow(), created_by, j(request), test_case_id, j(prompt_versions));
      return this.getRun(run_id);
    });
  }
  getRun(run_id) {
    const r = this.db.prepare('SELECT * FROM runs WHERE run_id = ?').get(run_id);
    return r ? this._hydrateRun(r) : null;
  }
  _hydrateRun(r) {
    return { ...r, request: parse(r.request_json), prompt_versions: parse(r.prompt_versions_json) };
  }
  updateRun(run_id, fields) {
    const allowed = ['status', 'current_step', 'token_total', 'cost_usd', 'kill_reason', 'request_json', 'prompt_versions_json'];
    const keys = Object.keys(fields).filter((k) => allowed.includes(k));
    if (!keys.length) return this.getRun(run_id);
    this.db.prepare(`UPDATE runs SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE run_id = ?`).run(...keys.map((k) => fields[k] ?? null), run_id);
    return this.getRun(run_id);
  }
  addUsage(run_id, tokens, costUsd) {
    this.db.prepare('UPDATE runs SET token_total = token_total + ?, cost_usd = cost_usd + ? WHERE run_id = ?').run(tokens, costUsd, run_id);
  }
  listAllRuns() {
    return this.db.prepare('SELECT * FROM runs ORDER BY run_id DESC').all().map((r) => this._hydrateRun(r));
  }

  /** Server-side visibility (Section 14A.2). user = { username, role }. */
  listRunsVisibleTo(user) {
    const all = this.listAllRuns();
    return all.filter((r) => this.canView(user, r));
  }
  canView(user, run) {
    if (run.created_by === user.username) return true;
    const open = this.db.prepare(`SELECT code FROM flags WHERE run_id = ? AND status = 'open' AND code GLOB 'E[1-8]'`).all(run.run_id).map((f) => f.code);
    // import lazily to keep this module free of routing knowledge duplication
    if (open.some((c) => this._routedTo(c, user.role))) return true;
    if (user.role === 'run_owner' && ['failed', 'killed', 'awaiting_human'].includes(run.status)) return true;
    if (run.status === 'killed' && run.kill_reason?.startsWith('K3:') && this._routedTo('K3', user.role)) return true;
    // Anyone who recorded a Step 9 decision or the final sign-off keeps access in every state (Section 14A.2: approved/
    // signed runs). Before this rule the Run Owner lost sight of a signed-off run while it waited for Step 10.
    const d = this.db.prepare('SELECT 1 FROM decisions WHERE run_id = ? AND decided_by = ? LIMIT 1').get(run.run_id, user.username);
    if (d) return true;
    // Anyone who acted on the run (the audit log records `asked_by` for every step, restart and continuation) keeps access,
    // so a Run Owner who restarted or continued a stopped run can still follow it while it is `running`.
    const acted = this.db.prepare('SELECT 1 FROM log_entries WHERE run_id = ? AND asked_by = ? LIMIT 1').get(run.run_id, user.username);
    if (acted) return true;
    // The Run Owner always sees a signed-off run (running at Step 10) and completed runs.
    if (user.role === 'run_owner') {
      const signed = this.db.prepare(`SELECT 1 FROM decisions WHERE run_id = ? AND escalation_id = 'FINAL_SIGNOFF' LIMIT 1`).get(run.run_id);
      if (signed || run.status === 'completed') return true;
    }
    return false;
  }

  // ---- per-run token cap overrides (K4 continuation) ----
  addCapOverride(run_id, { token_cap, set_by, reason }) {
    this.db.prepare('INSERT INTO run_cap_overrides (run_id, token_cap, set_by, reason, set_at) VALUES (?, ?, ?, ?, ?)')
      .run(run_id, token_cap, set_by, reason, utcNow());
  }
  listCapOverrides(run_id) { return this.db.prepare('SELECT * FROM run_cap_overrides WHERE run_id = ? ORDER BY seq').all(run_id); }
  effectiveCap(run_id, defaultCap) {
    const row = this.db.prepare('SELECT token_cap FROM run_cap_overrides WHERE run_id = ? ORDER BY seq DESC LIMIT 1').get(run_id);
    return row ? row.token_cap : defaultCap;
  }
  _routedTo(code, role) {
    return this.routing?.[code]?.includes(role) ?? false;
  }
  setRouting(table) { this.routing = table; }

  // ---- step results (append-only) ----
  nextAttempt(run_id, step) {
    return this.db.prepare('SELECT COALESCE(MAX(attempt), 0) + 1 AS n FROM step_results WHERE run_id = ? AND step = ?').get(run_id, step).n;
  }
  insertStepResult(r) {
    this.db.prepare(
      `INSERT INTO step_results (run_id, step, attempt, revision, status, output_json, input_tokens, output_tokens, model_id, started_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(r.run_id, r.step, r.attempt, r.revision ?? 1, r.status, j(r.output), r.input_tokens ?? 0, r.output_tokens ?? 0, r.model_id ?? null, r.started_at, r.finished_at);
  }
  setCurrent(run_id, step, attempt, revision = 1) {
    this.db.prepare('INSERT OR REPLACE INTO step_current (run_id, step, attempt, revision) VALUES (?, ?, ?, ?)').run(run_id, step, attempt, revision);
  }
  clearCurrent(run_id, step) {
    this.db.prepare('DELETE FROM step_current WHERE run_id = ? AND step = ?').run(run_id, step);
  }
  _hydrateResult(r) { return r ? { ...r, output: parse(r.output_json) } : null; }
  getCurrentResult(run_id, step) {
    return this._hydrateResult(this.db.prepare(
      `SELECT sr.* FROM step_current sc JOIN step_results sr
         ON sr.run_id = sc.run_id AND sr.step = sc.step AND sr.attempt = sc.attempt AND sr.revision = sc.revision
       WHERE sc.run_id = ? AND sc.step = ?`,
    ).get(run_id, step));
  }
  getLatestResult(run_id, step) {
    return this._hydrateResult(this.db.prepare('SELECT * FROM step_results WHERE run_id = ? AND step = ? ORDER BY seq DESC LIMIT 1').get(run_id, step));
  }
  listStepResults(run_id, step = null) {
    const rows = step == null
      ? this.db.prepare('SELECT * FROM step_results WHERE run_id = ? ORDER BY seq').all(run_id)
      : this.db.prepare('SELECT * FROM step_results WHERE run_id = ? AND step = ? ORDER BY seq').all(run_id, step);
    return rows.map((r) => this._hydrateResult(r));
  }

  // ---- log ----
  insertLog(e) {
    this.db.prepare(
      `INSERT INTO log_entries (run_id, step, agent, instruction_version, timestamp, asked_by, retrieved_json, answer_summary, flags_raised, flags_cleared, next_action)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(e.run_id, e.step, e.agent, e.instruction_version ?? null, e.timestamp ?? utcNow(), e.asked_by ?? null, j(e.retrieved ?? null), e.answer_summary ?? null, j(e.flags_raised ?? []), j(e.flags_cleared ?? []), e.next_action ?? null);
  }
  listLogs(run_id) {
    return this.db.prepare('SELECT * FROM log_entries WHERE run_id = ? ORDER BY seq').all(run_id)
      .map((r) => ({ ...r, retrieved: parse(r.retrieved_json), flags_raised: parse(r.flags_raised), flags_cleared: parse(r.flags_cleared) }));
  }

  // ---- registers ----
  addSource(run_id, s) {
    this.db.prepare(
      `INSERT INTO sources (run_id, source_id, url, domain, page_date, retrieved_at, figure_or_quote, passed_tests_json, used_by_step)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(run_id, s.source_id, s.url, s.domain, s.page_date ?? null, s.retrieved_at, s.figure_or_quote, j(s.passed_tests), s.used_by_step);
  }
  listSources(run_id) {
    return this.db.prepare('SELECT * FROM sources WHERE run_id = ? ORDER BY CAST(SUBSTR(source_id, 2) AS INTEGER)').all(run_id)
      .map((r) => ({ ...r, passed_tests: parse(r.passed_tests_json) }));
  }
  nextSourceId(run_id) {
    return `S${this.db.prepare(`SELECT COALESCE(MAX(CAST(SUBSTR(source_id, 2) AS INTEGER)), 0) + 1 AS n FROM sources WHERE run_id = ?`).get(run_id).n}`;
  }
  addCalculation(run_id, c) {
    this.db.prepare('INSERT INTO calculations (run_id, calc_id, formula, inputs_refs, result) VALUES (?, ?, ?, ?, ?)')
      .run(run_id, c.calc_id, c.formula, j(c.inputs_refs), j(c.result));
  }
  listCalculations(run_id) {
    return this.db.prepare('SELECT * FROM calculations WHERE run_id = ? ORDER BY seq').all(run_id)
      .map((r) => ({ ...r, inputs_refs: parse(r.inputs_refs), result: parse(r.result) }));
  }
  /** Latest row per calc_id is the current one; older rows remain as history. */
  currentCalculations(run_id) {
    const latest = new Map();
    for (const c of this.listCalculations(run_id)) latest.set(c.calc_id, c);
    return [...latest.values()];
  }
  raiseFlag(run_id, { code, raised_by_step, message = null }) {
    return this.tx(() => {
      const n = this.db.prepare(`SELECT COUNT(*) AS n FROM flags WHERE run_id = ?`).get(run_id).n + 1;
      const flag_id = `F${n}`;
      this.db.prepare('INSERT INTO flags (run_id, flag_id, code, raised_by_step, status, message, raised_at) VALUES (?, ?, ?, ?, \'open\', ?, ?)')
        .run(run_id, flag_id, code, raised_by_step, message, utcNow());
      return flag_id;
    });
  }
  clearFlag(run_id, flag_id, { cleared_by, reason }) {
    this.db.prepare(`UPDATE flags SET status = 'cleared', cleared_by = ?, reason = ? WHERE run_id = ? AND flag_id = ?`).run(cleared_by, reason, run_id, flag_id);
  }
  listFlags(run_id) {
    return this.db.prepare('SELECT * FROM flags WHERE run_id = ? ORDER BY CAST(SUBSTR(flag_id, 2) AS INTEGER)').all(run_id);
  }
  addDecision(run_id, d) {
    this.db.prepare(
      'INSERT INTO decisions (run_id, escalation_id, decision, new_value, decided_by, role, reason, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(run_id, d.escalation_id, d.decision, j(d.new_value ?? null), d.decided_by, d.role, d.reason, d.timestamp ?? utcNow());
  }
  listDecisions(run_id) { return this.db.prepare('SELECT * FROM decisions WHERE run_id = ? ORDER BY seq').all(run_id); }
  addHumanEdit(run_id, e) {
    this.db.prepare('INSERT INTO human_edits (run_id, section, words_before, words_after, edited_by, timestamp) VALUES (?, ?, ?, ?, ?, ?)')
      .run(run_id, e.section, e.words_before, e.words_after, e.edited_by, e.timestamp ?? utcNow());
  }
  listHumanEdits(run_id) { return this.db.prepare('SELECT * FROM human_edits WHERE run_id = ? ORDER BY seq').all(run_id); }

  // ---- locks & idempotency ----
  acquireLock(run_id, step) {
    try {
      this.db.prepare('INSERT INTO step_locks (run_id, step, locked_at) VALUES (?, ?, ?)').run(run_id, step, utcNow());
      return true;
    } catch (e) {
      if (/UNIQUE|PRIMARY/i.test(String(e.message))) return false;
      throw e;
    }
  }
  releaseLock(run_id, step) { this.db.prepare('DELETE FROM step_locks WHERE run_id = ? AND step = ?').run(run_id, step); }
  isLocked(run_id, step) { return !!this.db.prepare('SELECT 1 FROM step_locks WHERE run_id = ? AND step = ?').get(run_id, step); }
  lockedSteps(run_id) { return this.db.prepare('SELECT step FROM step_locks WHERE run_id = ?').all(run_id).map((r) => r.step); }
  clearStaleLocks() { this.db.exec('DELETE FROM step_locks'); }
  getIdempotent(scope, key) { return this.db.prepare('SELECT run_id FROM idempotency_keys WHERE scope = ? AND key = ?').get(scope, key)?.run_id ?? null; }
  putIdempotent(scope, key, run_id) {
    this.db.prepare('INSERT OR IGNORE INTO idempotency_keys (scope, key, run_id, created_at) VALUES (?, ?, ?, ?)').run(scope, key, run_id, utcNow());
  }

  // ---- auth support ----
  createUser({ username, display_name, role, password_hash = null }) {
    this.db.prepare('INSERT OR IGNORE INTO users (username, display_name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(username, display_name, role, password_hash, utcNow());
  }
  setPasswordHash(username, hash) { this.db.prepare('UPDATE users SET password_hash = ? WHERE username = ?').run(hash, username); }
  getUserByName(username) { return this.db.prepare('SELECT * FROM users WHERE username = ?').get(username) ?? null; }
  getUserById(id) { return this.db.prepare('SELECT * FROM users WHERE user_id = ?').get(id) ?? null; }
  listUsers() { return this.db.prepare('SELECT user_id, username, display_name, role FROM users ORDER BY user_id').all(); }
  passwordConfigured() { return !!this.db.prepare('SELECT 1 FROM users WHERE password_hash IS NOT NULL LIMIT 1').get(); }
  createSession(token_hash, user_id, expires_at) {
    this.db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(token_hash, user_id, utcNow(), expires_at);
  }
  getSession(token_hash) { return this.db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(token_hash) ?? null; }
  deleteSession(token_hash) { this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(token_hash); }
  purgeSessions() { this.db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(utcNow()); }

  // ---- settings / extraction usage ----
  getSetting(key) { const r = this.db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(key); return r ? parse(r.value_json) : null; }
  setSetting(key, value) { this.db.prepare('INSERT OR REPLACE INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(key, j(value), utcNow()); }
  logExtraction(e) {
    this.db.prepare('INSERT INTO intake_extractions (created_at, user_name, method, input_chars, screened_out, input_tokens, output_tokens, model_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(utcNow(), e.user_name, e.method, e.input_chars, e.screened_out ? 1 : 0, e.input_tokens ?? 0, e.output_tokens ?? 0, e.model_id ?? null);
  }
  listExtractions() { return this.db.prepare('SELECT * FROM intake_extractions ORDER BY id').all(); }
}
