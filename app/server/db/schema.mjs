// Shared persistence schema. Eight frozen logical entities (Core Contract v1.1 Section 21.9) with their frozen
// columns unrenamed, plus implementation-aligned support tables (users, sessions, app_settings,
// intake_extractions, step_current, step_locks, idempotency_keys). Extra columns on contract tables are
// implementation keys only (seq/id).
import { RUN_STATUS, STEP_STATUS } from '../../contracts/index.mjs';

const inList = (a) => a.map((s) => `'${s}'`).join(',');

const appendOnly = (table) => `
CREATE TRIGGER IF NOT EXISTS ${table}_no_update BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: ${table} rows are immutable'); END;
CREATE TRIGGER IF NOT EXISTS ${table}_no_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: ${table} rows cannot be deleted'); END;`;

export const MIGRATIONS = [
  {
    version: 1,
    sql: `
CREATE TABLE IF NOT EXISTS runs (
  run_id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  request_json TEXT NOT NULL,
  test_case_id TEXT,
  status TEXT NOT NULL CHECK (status IN (${inList(RUN_STATUS)})),
  current_step INTEGER NOT NULL DEFAULT 1 CHECK (current_step BETWEEN 1 AND 10),
  prompt_versions_json TEXT NOT NULL DEFAULT '{}',
  token_total INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  kill_reason TEXT
);

CREATE TABLE IF NOT EXISTS step_results (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL REFERENCES runs(run_id),
  step INTEGER NOT NULL CHECK (step BETWEEN 1 AND 10),
  attempt INTEGER NOT NULL CHECK (attempt >= 1),
  revision INTEGER NOT NULL CHECK (revision >= 1),
  status TEXT NOT NULL CHECK (status IN (${inList(STEP_STATUS)})),
  output_json TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  model_id TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  UNIQUE (run_id, step, attempt, revision)
);
${appendOnly('step_results')}

-- Which accepted result is current. Superseded attempts stay in step_results (Section 8.4 / 21.10).
CREATE TABLE IF NOT EXISTS step_current (
  run_id TEXT NOT NULL REFERENCES runs(run_id),
  step INTEGER NOT NULL,
  attempt INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  PRIMARY KEY (run_id, step),
  FOREIGN KEY (run_id, step, attempt, revision) REFERENCES step_results(run_id, step, attempt, revision)
);

CREATE TABLE IF NOT EXISTS log_entries (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL REFERENCES runs(run_id),
  step INTEGER NOT NULL,
  agent TEXT NOT NULL,
  instruction_version TEXT,
  timestamp TEXT NOT NULL,
  asked_by TEXT,
  retrieved_json TEXT,
  answer_summary TEXT,
  flags_raised TEXT,
  flags_cleared TEXT,
  next_action TEXT
);
${appendOnly('log_entries')}

CREATE TABLE IF NOT EXISTS sources (
  run_id TEXT NOT NULL REFERENCES runs(run_id),
  source_id TEXT NOT NULL,
  url TEXT NOT NULL,
  domain TEXT NOT NULL,
  page_date TEXT,
  retrieved_at TEXT NOT NULL,
  figure_or_quote TEXT NOT NULL,
  passed_tests_json TEXT NOT NULL,
  used_by_step INTEGER NOT NULL,
  PRIMARY KEY (run_id, source_id)
);
${appendOnly('sources')}

CREATE TABLE IF NOT EXISTS calculations (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL REFERENCES runs(run_id),
  calc_id TEXT NOT NULL CHECK (calc_id IN ('C1','C2','C3','C4','C5','C6','C7','C8')),
  formula TEXT NOT NULL,
  inputs_refs TEXT NOT NULL,
  result TEXT NOT NULL
);
${appendOnly('calculations')}

CREATE TABLE IF NOT EXISTS flags (
  run_id TEXT NOT NULL REFERENCES runs(run_id),
  flag_id TEXT NOT NULL,
  code TEXT NOT NULL,
  raised_by_step INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','cleared')),
  cleared_by TEXT,
  reason TEXT,
  message TEXT,
  raised_at TEXT,
  PRIMARY KEY (run_id, flag_id)
);
CREATE TRIGGER IF NOT EXISTS flags_no_delete BEFORE DELETE ON flags BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: flags cannot be deleted'); END;
CREATE TRIGGER IF NOT EXISTS flags_clear_needs_reason BEFORE UPDATE ON flags
  WHEN NEW.status = 'cleared' AND (NEW.cleared_by IS NULL OR NEW.reason IS NULL OR TRIM(NEW.reason) = '')
  BEGIN SELECT RAISE(ABORT, 'FLAG_CLEAR_REQUIRES_AUTHORIZED_REASON'); END;
CREATE TRIGGER IF NOT EXISTS flags_no_reopen BEFORE UPDATE ON flags
  WHEN OLD.status = 'cleared'
  BEGIN SELECT RAISE(ABORT, 'FLAG_ALREADY_CLEARED'); END;
CREATE TRIGGER IF NOT EXISTS flags_immutable_identity BEFORE UPDATE ON flags
  WHEN NEW.code <> OLD.code OR NEW.raised_by_step <> OLD.raised_by_step OR NEW.flag_id <> OLD.flag_id OR NEW.run_id <> OLD.run_id
  BEGIN SELECT RAISE(ABORT, 'FLAG_IDENTITY_IMMUTABLE'); END;

CREATE TABLE IF NOT EXISTS decisions (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL REFERENCES runs(run_id),
  escalation_id TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approve','change','reject')),
  new_value TEXT,
  decided_by TEXT NOT NULL,
  role TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (TRIM(reason) <> ''),
  timestamp TEXT NOT NULL
);
${appendOnly('decisions')}

CREATE TABLE IF NOT EXISTS human_edits (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL REFERENCES runs(run_id),
  section TEXT NOT NULL,
  words_before INTEGER NOT NULL,
  words_after INTEGER NOT NULL,
  edited_by TEXT NOT NULL,
  timestamp TEXT NOT NULL
);
${appendOnly('human_edits')}

-- Support tables (implementation-aligned, Section 14A.1) --
CREATE TABLE IF NOT EXISTS step_locks (
  run_id TEXT NOT NULL,
  step INTEGER NOT NULL,
  locked_at TEXT NOT NULL,
  PRIMARY KEY (run_id, step)
);
CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT NOT NULL,
  scope TEXT NOT NULL,
  run_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (scope, key)
);
CREATE TABLE IF NOT EXISTS users (
  user_id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL,
  password_hash TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(user_id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS intake_extractions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  user_name TEXT NOT NULL,
  method TEXT NOT NULL,
  input_chars INTEGER NOT NULL,
  screened_out INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  model_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_step_results_run ON step_results(run_id, step);
CREATE INDEX IF NOT EXISTS idx_log_run ON log_entries(run_id);
CREATE INDEX IF NOT EXISTS idx_flags_run ON flags(run_id);
`,
  },
  {
    // Member 1 final block (Section 14A.6): the Run Owner may continue a K4-stopped run with a logged per-run higher
    // token cap. Additive support table; no frozen entity is touched. Append-only: the latest row is the effective cap.
    version: 2,
    sql: `
CREATE TABLE IF NOT EXISTS run_cap_overrides (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL REFERENCES runs(run_id),
  token_cap INTEGER NOT NULL CHECK (token_cap > 0),
  set_by TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (TRIM(reason) <> ''),
  set_at TEXT NOT NULL
);
${appendOnly('run_cap_overrides')}
`,
  },
];

export function migrate(db) {
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  const done = new Set(db.prepare('SELECT version FROM schema_migrations').all().map((r) => r.version));
  for (const m of MIGRATIONS) {
    if (done.has(m.version)) continue;
    db.exec('BEGIN');
    try {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(m.version, new Date().toISOString());
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}
