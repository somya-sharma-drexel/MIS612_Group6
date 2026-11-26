// Traced figures: the ONLY way a number enters the final package (Section 8.2, 12.1, 21.5; Step 10 enforcement
// "summary numbers must equal stored values"). Each figure points at its stored source (a request field, a persisted
// calculation, or a numeric object in an accepted step output), carries a {value, ref} trace, and a display string
// produced by code. verifyFigures() recomputes every figure from the stored data, so a drifted or tampered number fails.
import { display } from './format.mjs';

const getPath = (o, path) => path.split('.').reduce((c, k) => (c == null ? undefined : c[k]), o);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** Resolve a figure source against stored data. Returns { value, ref } or null when the stored value is absent. */
export function resolveSource(data, source) {
  if (source.req) {
    const v = data.request?.[source.req];
    return isNum(v) ? { value: v, ref: `REQ.${source.req}` } : null;
  }
  if (source.calc) {
    const v = data.calcs?.[source.calc];
    return isNum(v) ? { value: v, ref: source.calc } : null;
  }
  const o = getPath(data.steps?.[source.step], source.path);
  return o && typeof o === 'object' && isNum(o.value) && typeof o.ref === 'string' ? { value: o.value, ref: o.ref } : null;
}

/** The complete list of figures the package may contain, derived from the stored data. */
export function figureSpecs(data) {
  const specs = [];
  const add = (key, label, format, source, optional = false) => specs.push({ key, label, format, source, optional });

  add('budget_min', 'Requested budget minimum', 'money', { req: 'budget_min' });
  add('budget_max', 'Requested budget maximum', 'money', { req: 'budget_max' });
  add('headcount', 'Headcount', 'integer', { req: 'headcount' });

  for (const p of ['p25', 'p50', 'p75']) {
    add(`bls_${p}`, `BLS annual pay, ${{ p25: '25th percentile', p50: 'median', p75: '75th percentile' }[p]}`, 'money', { step: 2, path: `bls.${p}` });
  }
  add('c4_gap', 'Budget midpoint vs BLS median (C4)', 'percent_signed', { calc: 'C4' });
  add('c1_ad_median', 'Median of job-ad midpoints (C1)', 'money', { calc: 'C1' }, true);
  add('c2_disagreement', 'BLS vs job-ad disagreement (C2)', 'percent', { calc: 'C2' }, true);
  add('c3_snapshot_diff', 'Live BLS vs snapshot difference (C3)', 'percent', { calc: 'C3' }, true);
  (data.steps?.[2]?.job_ads ?? []).forEach((_, i) => {
    add(`ad_${i + 1}_min`, `Job ad ${i + 1} minimum`, 'money', { step: 2, path: `job_ads.${i}.min` });
    add(`ad_${i + 1}_max`, `Job ad ${i + 1} maximum`, 'money', { step: 2, path: `job_ads.${i}.max` });
  });

  add('pay_min', 'Posted pay minimum', 'money', { step: 3, path: 'pay_range.min' });
  add('pay_max', 'Posted pay maximum', 'money', { step: 3, path: 'pay_range.max' });

  add('applicants_low', 'Expected applicants, low', 'integer', { step: 5, path: 'expected_applicants.low' });
  add('applicants_high', 'Expected applicants, high', 'integer', { step: 5, path: 'expected_applicants.high' });
  add('c5_channel_cost', 'Channel cost total (C5)', 'money', { calc: 'C5' });

  (data.steps?.[6]?.stages ?? []).forEach((_, i) => add(`stage_${i + 1}_duration`, `Interview stage ${i + 1} duration`, 'minutes', { step: 6, path: `stages.${i}.duration_min` }));
  (data.steps?.[7]?.phases ?? []).forEach((_, i) => add(`phase_${i + 1}_weeks`, `Planning phase ${i + 1} duration`, 'weeks', { step: 7, path: `phases.${i}.weeks` }));
  add('c7_cost_per_hire', 'Projected cost per hire (C7)', 'money', { calc: 'C7' });
  add('c8_recruiter_hours', 'Recruiter hours (C8)', 'hours', { calc: 'C8' });
  return specs;
}

/** Build the figure table. Throws Error listing every required value that is missing from storage. */
export function buildFigures(data) {
  const figures = {};
  const missing = [];
  for (const s of figureSpecs(data)) {
    const r = resolveSource(data, s.source);
    if (!r) { if (!s.optional) missing.push(`${s.key} (${JSON.stringify(s.source)})`); continue; }
    figures[s.key] = { key: s.key, label: s.label, value: r.value, ref: r.ref, format: s.format, display: display(s.format, r.value), source: s.source };
  }
  if (missing.length) throw new Error(`Stored values required by the package are missing: ${missing.join('; ')}`);
  return figures;
}

/** Recompute every figure from stored data and compare. Returns a list of discrepancies (empty = no numeric drift). */
export function verifyFigures(figures, data) {
  const errors = [];
  if (!figures || typeof figures !== 'object') return ['package has no figure table'];
  const expectedKeys = new Set();
  for (const s of figureSpecs(data)) {
    const r = resolveSource(data, s.source);
    const f = figures[s.key];
    if (!r) { if (f) errors.push(`${s.key}: figure present but its stored source no longer exists`); else if (!s.optional) errors.push(`${s.key}: stored value missing`); continue; }
    expectedKeys.add(s.key);
    if (!f) { errors.push(`${s.key}: figure missing from package`); continue; }
    if (JSON.stringify(f.source) !== JSON.stringify(s.source)) errors.push(`${s.key}: source differs from the stored provenance`);
    if (f.value !== r.value) errors.push(`${s.key}: package value ${f.value} != stored value ${r.value}`);
    if (f.ref !== r.ref) errors.push(`${s.key}: ref ${f.ref} != stored ref ${r.ref}`);
    if (f.display !== display(s.format, r.value)) errors.push(`${s.key}: display "${f.display}" != "${display(s.format, r.value)}"`);
  }
  for (const k of Object.keys(figures)) if (!expectedKeys.has(k)) errors.push(`${k}: figure has no stored source`);
  return errors;
}
