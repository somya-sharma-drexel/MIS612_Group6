// Step 1 deterministic validation (Section 7 / 21.4: "Code validates required fields and computes <4-week start flag").
// Driven by the KB-REQ-v1 field list. Never guesses or repairs values.
import { isIsoDate, isPlainObject } from '../../../contracts/index.mjs';

const MS_DAY = 86_400_000;
const isStr = (v) => typeof v === 'string';
const blank = (v) => v === undefined || v === null || (isStr(v) && v.trim() === '');

export const utcDateString = (d) => d.toISOString().slice(0, 10);
export const daysBetween = (fromIso, toIso) => Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / MS_DAY);

/**
 * @returns {{status, missing_fields:string[], flags:{code,message}[], validated_request:object|null, problems:{field,code,message}[]}}
 */
export function validateRequest(request, kbReq, now = new Date()) {
  const fields = kbReq.content.fields;
  const threshold = kbReq.content.start_soon_threshold_days ?? 28;
  const problems = [];
  const out = {};
  const missing = (field, message) => problems.push({ field, code: 'MISSING_FIELD', message });
  const invalid = (field, message) => problems.push({ field, code: 'INVALID_FIELD', message });

  if (!isPlainObject(request)) {
    for (const f of fields) missing(f.name, `${f.name} is required`);
    return finish(null);
  }

  for (const f of fields) {
    const v = request[f.name];
    if (f.type === 'object') {
      if (blank(v)) { missing(f.name, `${f.name} is required`); continue; }
      if (!isPlainObject(v)) { invalid(f.name, `${f.name} must be an object`); continue; }
      const obj = {};
      for (const [sub, t] of Object.entries(f.shape)) {
        const sv = v[sub];
        if (blank(sv)) missing(`${f.name}.${sub}`, `${f.name}.${sub} is required`);
        else if (t === 'string' && !isStr(sv)) invalid(`${f.name}.${sub}`, `${f.name}.${sub} must be text`);
        else obj[sub] = sv.trim();
      }
      if (Object.keys(obj).length === Object.keys(f.shape).length) out[f.name] = obj;
      continue;
    }
    if (f.type === 'string[]') {
      if (v === undefined || v === null) { missing(f.name, `${f.name} is required`); continue; }
      if (!Array.isArray(v) || !v.every(isStr)) { invalid(f.name, `${f.name} must be a list of text items`); continue; }
      const items = v.map((s) => s.trim()).filter(Boolean);
      if (items.length < (f.min_items ?? 0)) { (f.min_items > 0 ? missing : invalid)(f.name, `${f.name} needs at least ${f.min_items} item(s)`); continue; }
      out[f.name] = items;
      continue;
    }
    if (blank(v)) { f.required ? missing(f.name, `${f.name} is required`) : null; continue; }
    switch (f.type) {
      case 'string':
        if (!isStr(v)) invalid(f.name, `${f.name} must be text`); else out[f.name] = v.trim();
        break;
      case 'enum':
        if (!f.values.includes(v)) invalid(f.name, `${f.name} must be one of: ${f.values.join(', ')}`); else out[f.name] = v;
        break;
      case 'number':
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) invalid(f.name, `${f.name} must be a non-negative number`); else out[f.name] = v;
        break;
      case 'integer':
        if (!Number.isInteger(v) || v < (f.min ?? -Infinity)) invalid(f.name, `${f.name} must be a whole number >= ${f.min ?? 0}`); else out[f.name] = v;
        break;
      case 'date':
        if (!isIsoDate(v)) invalid(f.name, `${f.name} must be a real date in YYYY-MM-DD form`); else out[f.name] = v;
        break;
      default:
        invalid(f.name, `unsupported field type ${f.type}`);
    }
  }

  for (const f of fields.filter((x) => x.gte)) {
    if (typeof out[f.name] === 'number' && typeof out[f.gte] === 'number' && out[f.name] < out[f.gte]) {
      invalid(f.name, `${f.name} must be >= ${f.gte}`);
      delete out[f.name];
    }
  }

  const flags = [];
  if (out.requested_start_date) {
    const days = daysBetween(utcDateString(now), out.requested_start_date);
    if (days < 0) { invalid('requested_start_date', 'requested_start_date is in the past'); delete out.requested_start_date; }
    else if (days < threshold) flags.push({ code: 'START_DATE_SOON', message: `Requested start date is ${days} day(s) (${(days / 7).toFixed(1)} weeks) away, which is under ${threshold / 7} weeks.` });
  }

  const known = new Set(fields.map((f) => f.name));
  const unknown = Object.keys(request).filter((k) => !known.has(k));
  if (unknown.length) flags.push({ code: 'UNKNOWN_FIELD_IGNORED', message: `Ignored fields not in KB-REQ-v1: ${unknown.join(', ')}` });

  return finish(flags);

  function finish(f) {
    if (problems.length) {
      return {
        status: 'returned',
        missing_fields: [...new Set(problems.map((p) => p.field))],
        flags: problems.map((p) => ({ code: p.code, message: p.message })),
        validated_request: null,
        problems,
      };
    }
    // Rebuild in contract field order so downstream consumers see a stable shape.
    const ordered = Object.fromEntries(fields.map((x) => [x.name, out[x.name]]));
    return { status: 'passed', missing_fields: [], flags: f ?? [], validated_request: ordered, problems: [] };
  }
}
