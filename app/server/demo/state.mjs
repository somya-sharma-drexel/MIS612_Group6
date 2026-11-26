// Shared DEMO SNAPSHOT (plain JSON). Lets three people role-play one run in sequence on their own machines: export after your part,
// commit, push; the next person pulls and imports it into their local SQLite database and carries on.
//
// Design rules (docs/decisions.md DEC-60..):
//  * SQLite stays the real database. A snapshot holds RUN DATA ONLY: never users, sessions, settings, idempotency keys, locks or
//    extraction logs, and never a key (export refuses instead of silently redacting).
//  * Rows are exported without their local `seq` numbers (those are global to a database and would collide between machines).
//    Order within a run is preserved and every row is fingerprinted (SHA-256 of canonical JSON); a whole-run digest seals the file.
//  * Import is all-or-nothing. A run that already exists locally is CONTINUED only if every local append-only history row is an
//    exact prefix of the snapshot's; anything else is refused as DEMO_STATE_DIVERGED so nobody silently overwrites a teammate.
// This module receives the store by injection and never imports persistence code.
import crypto from 'node:crypto';
import { ENTITY_COLUMNS, RUN_STATUS, STEP_STATUS, HUMAN_DECISION, CONTRACT_VERSION, isRunId, isCalcId } from '../../contracts/index.mjs';

export const FORMAT = 'hpg-demo-state';
export const FORMAT_VERSION = 1;

export class DemoStateError extends Error {
  constructor(code, message, details = undefined) { super(message); this.name = 'DemoStateError'; this.code = code; this.details = details; }
}

// Exported columns per table (no run_id: it is implied by the run entry; no seq: see header). JSON-text columns hold parsed values.
const COLUMNS = {
  runs: ['run_id', 'created_at', 'created_by', 'request_json', 'test_case_id', 'status', 'current_step', 'prompt_versions_json', 'token_total', 'cost_usd', 'kill_reason'],
  step_results: ['step', 'attempt', 'revision', 'status', 'output_json', 'input_tokens', 'output_tokens', 'model_id', 'started_at', 'finished_at'],
  step_current: ['step', 'attempt', 'revision'],
  log_entries: ['step', 'agent', 'instruction_version', 'timestamp', 'asked_by', 'retrieved_json', 'answer_summary', 'flags_raised', 'flags_cleared', 'next_action'],
  sources: ['source_id', 'url', 'domain', 'page_date', 'retrieved_at', 'figure_or_quote', 'passed_tests_json', 'used_by_step'],
  calculations: ['calc_id', 'formula', 'inputs_refs', 'result'],
  flags: ['flag_id', 'code', 'raised_by_step', 'status', 'cleared_by', 'reason', 'message', 'raised_at'],
  decisions: ['escalation_id', 'decision', 'new_value', 'decided_by', 'role', 'reason', 'timestamp'],
  human_edits: ['section', 'words_before', 'words_after', 'edited_by', 'timestamp'],
  run_cap_overrides: ['token_cap', 'set_by', 'reason', 'set_at'],
};
const JSON_COLS = {
  runs: ['request_json', 'prompt_versions_json'], step_results: ['output_json'], log_entries: ['retrieved_json', 'flags_raised', 'flags_cleared'],
  sources: ['passed_tests_json'], calculations: ['inputs_refs', 'result'], decisions: ['new_value'],
};
const ORDER = {
  step_results: 'seq', log_entries: 'seq', calculations: 'seq', decisions: 'seq', human_edits: 'seq', run_cap_overrides: 'seq',
  sources: 'CAST(SUBSTR(source_id, 2) AS INTEGER)', flags: 'CAST(SUBSTR(flag_id, 2) AS INTEGER)', step_current: 'step',
};
/** Tables whose rows are only ever appended (the continuation rule compares these as prefixes). */
export const APPEND_ONLY = ['step_results', 'log_entries', 'sources', 'calculations', 'decisions', 'human_edits', 'run_cap_overrides'];
export const TABLES = [...APPEND_ONLY, 'flags', 'step_current'];

// Drift guard: every frozen persistence column (Core Contract v1.1 Section 21.9) must travel in the snapshot.
for (const [table, cols] of Object.entries(ENTITY_COLUMNS)) {
  const have = new Set(COLUMNS[table] ?? []);
  for (const c of cols) if (c !== 'run_id' && !have.has(c)) throw new Error(`demo-state: frozen column ${table}.${c} is not exported`);
}

// ---------------------------------------------------------------------------------------------- hashing
export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}
const sha = (v) => crypto.createHash('sha256').update(canonical(v)).digest('hex');

/** Recompute row hashes and the run digest in place (also used by tests to forge a self-consistent file). */
export function sealRun(entry) {
  entry.row_hashes = Object.fromEntries(TABLES.map((t) => [t, entry.tables[t].map(sha)]));
  entry.digest = sha({ run: entry.run, tables: entry.tables });
  return entry;
}

// ---------------------------------------------------------------------------------------------- reading a run
const parseJson = (v, where) => {
  if (v === null || v === undefined) return null;
  try { return JSON.parse(v); } catch { throw new DemoStateError('DEMO_STATE_INVALID', `Stored data is not valid JSON (${where}).`); }
};

export function readRun(store, run_id) {
  const db = store.db;
  const raw = db.prepare('SELECT * FROM runs WHERE run_id = ?').get(run_id);
  if (!raw) throw new DemoStateError('DEMO_STATE_NOT_FOUND', `Run ${run_id} does not exist in this database.`);
  const shape = (table, row) => Object.fromEntries(COLUMNS[table].map((c) => [c, (JSON_COLS[table] ?? []).includes(c) ? parseJson(row[c], `${table}.${c}`) : row[c] ?? null]));
  const run = shape('runs', raw);
  const tables = {};
  for (const t of TABLES) {
    tables[t] = db.prepare(`SELECT * FROM ${t} WHERE run_id = ? ORDER BY ${ORDER[t]}`).all(run_id).map((r) => shape(t, r));
  }
  return sealRun({ run_id, run, tables });
}

// ---------------------------------------------------------------------------------------------- secrets
const KEY_PATTERNS = [/sk-ant-[A-Za-z0-9_-]{8,}/, /sk-[A-Za-z0-9_-]{16,}/, /Bearer\s+[A-Za-z0-9._~+/=-]{12,}/i];

function findSecrets(entry, secrets) {
  const hits = [];
  const test = (value, table, field) => {
    const text = typeof value === 'string' ? value : JSON.stringify(value ?? '');
    if (KEY_PATTERNS.some((re) => re.test(text)) || secrets.some((s) => text.includes(s))) hits.push({ run_id: entry.run_id, table, field });
  };
  for (const [field, value] of Object.entries(entry.run)) test(value, 'runs', field);
  for (const t of TABLES) for (const row of entry.tables[t]) for (const [field, value] of Object.entries(row)) test(value, t, field);
  const seen = new Set();
  return hits.filter((h) => { const k = `${h.table}.${h.field}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

// ---------------------------------------------------------------------------------------------- export
export function exportDemoState(store, { runIds = null, now = new Date(), appVersion = null, secrets = [] } = {}) {
  const ids = runIds ?? store.db.prepare('SELECT run_id FROM runs ORDER BY run_id').all().map((r) => r.run_id);
  const keys = secrets.filter((s) => typeof s === 'string' && s.length >= 8);
  const runs = ids.map((id) => readRun(store, id));
  for (const e of runs) {
    const hits = findSecrets(e, keys);
    if (hits.length) {
      throw new DemoStateError('DEMO_STATE_SECRET',
        `Run ${e.run_id} contains something that looks like an API key or token (${hits.slice(0, 5).map((h) => `${h.table}.${h.field}`).join(', ')}). A snapshot never stores keys, so nothing was written. `
        + 'Do not paste keys into requests. Remove that run or export only the other runs with --run.', hits);
    }
  }
  const schema = store.db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get().v;
  return { format: FORMAT, format_version: FORMAT_VERSION, contract_version: CONTRACT_VERSION, app_version: appVersion, schema_version: schema, exported_at: now.toISOString(), runs };
}

export const serializeSnapshot = (snapshot) => `${JSON.stringify(snapshot, null, 2)}\n`;

// ---------------------------------------------------------------------------------------------- validation
const bad = (message, details) => new DemoStateError('DEMO_STATE_INVALID', message, details);
const isInt = (v) => Number.isInteger(v);

function validateEntry(entry, i) {
  const at = `runs[${i}]`;
  if (!entry || typeof entry !== 'object') throw bad(`${at} is not an object.`);
  if (!isRunId(entry.run_id)) throw bad(`${at}.run_id is not a valid run id.`);
  const where = (s) => `${entry.run_id}: ${s}`;
  const run = entry.run;
  if (!run || run.run_id !== entry.run_id) throw bad(where('run row is missing or has a different run_id.'));
  if (Object.keys(run).sort().join() !== [...COLUMNS.runs].sort().join()) throw bad(where('run row has missing or unexpected fields.'));
  if (!RUN_STATUS.includes(run.status)) throw bad(where(`unknown run status "${run.status}".`));
  if (!isInt(run.current_step) || run.current_step < 1 || run.current_step > 10) throw bad(where('current_step must be 1-10.'));
  if (!run.request_json || typeof run.request_json !== 'object' || !run.prompt_versions_json || typeof run.prompt_versions_json !== 'object') throw bad(where('request or prompt versions are missing.'));
  if (!entry.tables || !entry.row_hashes) throw bad(where('tables or row_hashes are missing.'));
  for (const t of TABLES) {
    const rows = entry.tables[t];
    if (!Array.isArray(rows)) throw bad(where(`table ${t} is missing.`));
    if (!Array.isArray(entry.row_hashes[t]) || entry.row_hashes[t].length !== rows.length) throw bad(where(`row hashes for ${t} are missing or the wrong length.`));
    for (const [n, row] of rows.entries()) {
      if (!row || typeof row !== 'object' || Object.keys(row).sort().join() !== [...COLUMNS[t]].sort().join()) throw bad(where(`${t} row ${n + 1} has missing or unexpected fields.`));
    }
  }
  if (Object.keys(entry.tables).some((k) => !TABLES.includes(k))) throw bad(where('unknown table in snapshot.'));
  const results = entry.tables.step_results;
  const keys = new Set();
  for (const r of results) {
    if (!STEP_STATUS.includes(r.status)) throw bad(where(`unknown step status "${r.status}".`));
    if (!isInt(r.step) || r.step < 1 || r.step > 10 || !isInt(r.attempt) || r.attempt < 1 || !isInt(r.revision) || r.revision < 1) throw bad(where('step_results has an invalid step/attempt/revision.'));
    const k = `${r.step}/${r.attempt}/${r.revision}`;
    if (keys.has(k)) throw bad(where(`duplicate step result ${k}.`));
    keys.add(k);
  }
  for (const c of entry.tables.step_current) if (!keys.has(`${c.step}/${c.attempt}/${c.revision}`)) throw bad(where(`step_current points at a step result that does not exist (step ${c.step}).`));
  for (const c of entry.tables.calculations) if (!isCalcId(c.calc_id)) throw bad(where(`invalid calculation id ${c.calc_id}.`));
  for (const s of entry.tables.sources) if (!/^S\d+$/.test(s.source_id)) throw bad(where(`invalid source id ${s.source_id}.`));
  for (const f of entry.tables.flags) {
    if (!/^F\d+$/.test(f.flag_id) || !['open', 'cleared'].includes(f.status)) throw bad(where(`invalid flag ${f.flag_id}.`));
    if (f.status === 'cleared' && (!f.cleared_by || !String(f.reason ?? '').trim())) throw bad(where(`cleared flag ${f.flag_id} has no authorized reason.`));
  }
  for (const d of entry.tables.decisions) if (!HUMAN_DECISION.includes(d.decision)) throw bad(where(`invalid decision "${d.decision}".`));
  // seal: tampering with any value, hash or digest is rejected
  for (const t of TABLES) {
    entry.tables[t].forEach((row, n) => { if (sha(row) !== entry.row_hashes[t][n]) throw bad(where(`${t} row ${n + 1} does not match its fingerprint; the file was changed after export.`)); });
  }
  if (sha({ run: entry.run, tables: entry.tables }) !== entry.digest) throw bad(where('the run digest does not match; the file was changed after export.'));
}

export function validateSnapshot(snapshot, store) {
  if (!snapshot || snapshot.format !== FORMAT) throw new DemoStateError('DEMO_STATE_UNSUPPORTED', 'This is not a demo snapshot file.');
  if (snapshot.format_version !== FORMAT_VERSION) throw new DemoStateError('DEMO_STATE_UNSUPPORTED', `Snapshot format ${snapshot.format_version} is not supported (this app reads format ${FORMAT_VERSION}).`);
  if (snapshot.contract_version !== CONTRACT_VERSION) throw new DemoStateError('DEMO_STATE_UNSUPPORTED', `Snapshot was made for Core Contract ${snapshot.contract_version}; this app is ${CONTRACT_VERSION}.`);
  const local = store.db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get().v;
  if (!isInt(snapshot.schema_version) || snapshot.schema_version > local) throw new DemoStateError('DEMO_STATE_UNSUPPORTED', 'The snapshot was made by a newer version of the app (database schema). Pull the latest code first.');
  if (!Array.isArray(snapshot.runs)) throw bad('The snapshot has no runs list.');
  const seen = new Set();
  snapshot.runs.forEach((e, i) => { validateEntry(e, i); if (seen.has(e.run_id)) throw bad(`${e.run_id} appears twice.`); seen.add(e.run_id); });
}

// ---------------------------------------------------------------------------------------------- planning (what would import do?)
const diverged = (run_id, why) => new DemoStateError('DEMO_STATE_DIVERGED',
  `Run ${run_id} in this database and in the snapshot have different histories (${why}), so nothing was imported. `
  + 'This usually means two people worked on the same run at the same time, or the snapshot is older than your local copy. '
  + 'Recover by importing into a fresh database (stop the app, delete your local data file app/data/hpg.db and import again), or start from the file of the person who went last.');

function planRun(store, entry) {
  const exists = store.db.prepare('SELECT 1 FROM runs WHERE run_id = ?').get(entry.run_id);
  const counts = (from) => Object.fromEntries(APPEND_ONLY.map((t) => [t, entry.tables[t].length - (from?.[t] ?? 0)]));
  if (!exists) return { run_id: entry.run_id, action: 'insert', offsets: {}, new_flags: entry.tables.flags.map((f) => f.flag_id), new_rows: counts(null) };
  const local = readRun(store, entry.run_id);
  if (local.digest === entry.digest) return { run_id: entry.run_id, action: 'unchanged', offsets: null, new_flags: [], new_rows: {} };
  if (local.run.created_at !== entry.run.created_at || local.run.created_by !== entry.run.created_by) throw diverged(entry.run_id, 'a different run was created with the same id');
  const offsets = {};
  for (const t of APPEND_ONLY) {
    const lh = local.row_hashes[t]; const sh = entry.row_hashes[t];
    if (lh.length > sh.length) throw diverged(entry.run_id, `your copy has newer ${t.replaceAll('_', ' ')} than the file`);
    for (let i = 0; i < lh.length; i++) if (lh[i] !== sh[i]) throw diverged(entry.run_id, `${t.replaceAll('_', ' ')} differ at row ${i + 1}`);
    offsets[t] = lh.length;
  }
  const snapFlags = new Map(entry.tables.flags.map((f) => [f.flag_id, f]));
  const advance = [];
  for (const lf of local.tables.flags) {
    const sf = snapFlags.get(lf.flag_id);
    if (!sf) throw diverged(entry.run_id, `flag ${lf.flag_id} is missing from the file`);
    for (const k of ['code', 'raised_by_step', 'message', 'raised_at']) if (lf[k] !== sf[k]) throw diverged(entry.run_id, `flag ${lf.flag_id} differs`);
    if (lf.status === 'cleared' && (sf.status !== 'cleared' || sf.cleared_by !== lf.cleared_by || sf.reason !== lf.reason)) throw diverged(entry.run_id, `flag ${lf.flag_id} was cleared differently`);
    if (lf.status === 'open' && sf.status === 'cleared') advance.push(sf);
  }
  const localIds = new Set(local.tables.flags.map((f) => f.flag_id));
  return { run_id: entry.run_id, action: 'continue', offsets, advance_flags: advance, new_flags: entry.tables.flags.filter((f) => !localIds.has(f.flag_id)).map((f) => f.flag_id), new_rows: counts(offsets) };
}

// ---------------------------------------------------------------------------------------------- applying
const toDb = (v) => (v === null || v === undefined ? null : JSON.stringify(v));

function applyRun(store, entry, plan) {
  const db = store.db; const id = entry.run_id; const r = entry.run;
  const col = (table, row, c) => ((JSON_COLS[table] ?? []).includes(c) ? toDb(row[c]) : row[c] ?? null);
  if (plan.action === 'insert') {
    db.prepare(`INSERT INTO runs (run_id, created_at, created_by, request_json, test_case_id, status, current_step, prompt_versions_json, token_total, cost_usd, kill_reason)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, r.created_at, r.created_by, toDb(r.request_json), r.test_case_id, r.status, r.current_step, toDb(r.prompt_versions_json), r.token_total, r.cost_usd, r.kill_reason);
  } else {
    db.prepare(`UPDATE runs SET request_json = ?, test_case_id = ?, status = ?, current_step = ?, prompt_versions_json = ?, token_total = ?, cost_usd = ?, kill_reason = ? WHERE run_id = ?`)
      .run(toDb(r.request_json), r.test_case_id, r.status, r.current_step, toDb(r.prompt_versions_json), r.token_total, r.cost_usd, r.kill_reason, id);
  }
  for (const t of APPEND_ONLY) {
    const cols = COLUMNS[t];
    const stmt = db.prepare(`INSERT INTO ${t} (run_id, ${cols.join(', ')}) VALUES (?, ${cols.map(() => '?').join(', ')})`);
    for (const row of entry.tables[t].slice(plan.offsets[t] ?? 0)) stmt.run(id, ...cols.map((c) => col(t, row, c)));
  }
  const fcols = COLUMNS.flags;
  const insertFlag = db.prepare(`INSERT INTO flags (run_id, ${fcols.join(', ')}) VALUES (?, ${fcols.map(() => '?').join(', ')})`);
  const fresh = new Set(plan.new_flags);
  for (const f of entry.tables.flags) if (fresh.has(f.flag_id)) insertFlag.run(id, ...fcols.map((c) => f[c] ?? null));
  for (const f of plan.advance_flags ?? []) db.prepare(`UPDATE flags SET status = 'cleared', cleared_by = ?, reason = ? WHERE run_id = ? AND flag_id = ?`).run(f.cleared_by, f.reason, id, f.flag_id);
  db.prepare('DELETE FROM step_current WHERE run_id = ?').run(id);
  for (const c of entry.tables.step_current) db.prepare('INSERT INTO step_current (run_id, step, attempt, revision) VALUES (?, ?, ?, ?)').run(id, c.step, c.attempt, c.revision);
}

// ---------------------------------------------------------------------------------------------- import
/** @returns {{dryRun:boolean, runs:{run_id,action:'insert'|'continue'|'unchanged',status,current_step,new_rows}[]}} */
export function importDemoState(store, snapshot, { dryRun = false } = {}) {
  validateSnapshot(snapshot, store);
  const plans = snapshot.runs.map((e) => planRun(store, e));
  if (!dryRun) {
    store.tx(() => { snapshot.runs.forEach((e, i) => { if (plans[i].action !== 'unchanged') applyRun(store, e, plans[i]); }); });
  }
  return {
    dryRun,
    runs: snapshot.runs.map((e, i) => ({ run_id: e.run_id, action: plans[i].action, status: e.run.status, current_step: e.run.current_step, new_rows: { ...plans[i].new_rows, flags: plans[i].new_flags.length + (plans[i].advance_flags?.length ?? 0) } })),
  };
}

export function summarizeEntry(entry) {
  const t = entry.tables;
  return { run_id: entry.run_id, status: entry.run.status, current_step: entry.run.current_step, test_case_id: entry.run.test_case_id, steps: t.step_results.length, flags: t.flags.length, decisions: t.decisions.length, log_entries: t.log_entries.length };
}
