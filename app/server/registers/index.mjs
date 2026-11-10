// Source, calculation and flag registers (Section 8.4, 21.5-21.9). Called ONLY by the orchestrator, inside its
// transaction. Steps return candidate records as JSON; this module validates them and writes through the store.
import { isCalcId, isSourceId, SOURCE_PASSED_TESTS_KEYS, isPlainObject } from '../../contracts/index.mjs';

/** Register passing sources once per run with stable S IDs. Failing sources are dropped and reported, never silently kept. */
export function commitSources(store, run_id, step, sources = []) {
  const registered = [];
  const dropped = [];
  for (const s of sources) {
    const tests = s?.passed_tests;
    const shapeOk = isPlainObject(s) && typeof s.url === 'string' && typeof s.domain === 'string' && typeof s.retrieved_at === 'string'
      && typeof s.figure_or_quote === 'string' && isPlainObject(tests) && SOURCE_PASSED_TESTS_KEYS.every((k) => typeof tests[k] === 'boolean');
    if (!shapeOk) { dropped.push({ url: s?.url ?? null, reason: 'SOURCE_RECORD_MALFORMED' }); continue; }
    const failed = SOURCE_PASSED_TESTS_KEYS.filter((k) => !tests[k]);
    if (failed.length) { dropped.push({ url: s.url, reason: `SOURCE_FAILED_FITNESS:${failed.join(',')}` }); continue; }
    const source_id = s.source_id && isSourceId(s.source_id) ? s.source_id : store.nextSourceId(run_id);
    store.addSource(run_id, { ...s, source_id, used_by_step: s.used_by_step ?? step });
    registered.push(source_id);
  }
  return { registered, dropped };
}

export function commitCalculations(store, run_id, calcs = []) {
  const ids = [];
  for (const c of calcs) {
    if (!isPlainObject(c) || !isCalcId(c.calc_id) || typeof c.formula !== 'string' || !Array.isArray(c.inputs_refs) || c.result === undefined) {
      const e = new Error('Calculation record malformed'); e.code = 'CALCULATION_MALFORMED'; throw e;
    }
    store.addCalculation(run_id, c);
    ids.push(c.calc_id);
  }
  return ids;
}

/** Raise flags once per (code, raising step) while one is open - duplicate attempts must not duplicate flags. */
export function raiseFlags(store, run_id, step, flags = []) {
  const open = store.listFlags(run_id).filter((f) => f.status === 'open');
  const raised = [];
  for (const f of flags) {
    if (open.some((o) => o.code === f.code && o.raised_by_step === step)) continue;
    raised.push({ flag_id: store.raiseFlag(run_id, { code: f.code, raised_by_step: step, message: f.message ?? null }), code: f.code });
  }
  return raised;
}

/** Registry used by the K1 trace algorithm (Section 12.1). */
export function buildTraceRegistry(store, run_id, kb, reqFieldNames) {
  return {
    req: new Set(reqFieldNames),
    kb: new Set(kb.ids()),
    sources: new Set(store.listSources(run_id).map((s) => s.source_id)),
    calcs: new Set(store.listCalculations(run_id).map((c) => c.calc_id)),
    calcInputs: new Map(store.currentCalculations(run_id).map((c) => [c.calc_id, c.inputs_refs])),
  };
}
