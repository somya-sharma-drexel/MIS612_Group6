// Shared logging infrastructure: (1) redacted console logger, (2) run-audit logger that writes log_entries
// through the store (Section 12). Agents never write the audit log directly; the orchestrator does.
import { createRedactor } from './redact.mjs';

export function createLogger({ getSecrets = () => [], sink = console, silent = process.env.HPG_LOG === 'silent' } = {}) {
  const { redactString, redactDeep } = createRedactor(getSecrets);
  const emit = (level, msg, meta) => {
    if (silent) return;
    const line = `[${new Date().toISOString()}] ${level.toUpperCase()} ${redactString(msg)}${meta ? ' ' + JSON.stringify(redactDeep(meta)) : ''}`;
    (level === 'error' ? sink.error : sink.log).call(sink, line);
  };
  return {
    info: (m, meta) => emit('info', m, meta),
    warn: (m, meta) => emit('warn', m, meta),
    error: (m, meta) => emit('error', m, meta),
    redactString,
    redactDeep,
  };
}

/** Audit-log writer bound to a store + redactor. */
export function createAuditLog(store, redactor) {
  return {
    entry(e) {
      store.insertLog({
        ...e,
        retrieved: e.retrieved === undefined ? null : redactor.redactDeep(e.retrieved),
        answer_summary: e.answer_summary == null ? null : redactor.redactString(e.answer_summary),
      });
    },
  };
}
