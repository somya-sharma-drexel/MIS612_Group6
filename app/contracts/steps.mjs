// Core Contract v1.1, Section 21.4 - Step output interface checks.
// Handoff A implements the full Step 1 validator. Steps 2-10 expose key presence only; their owners add full
// validators inside their own modules without changing these key lists.
import { isPlainObject } from './util.mjs';
import { STEP_OUTPUT_KEYS } from './registries.mjs';

export function checkOutputKeys(step, output) {
  const keys = STEP_OUTPUT_KEYS[step];
  if (!keys) return [`unknown step ${step}`];
  if (!isPlainObject(output)) return ['output must be an object'];
  return keys.filter((k) => !(k in output)).map((k) => `missing output key: ${k}`);
}

/** Step 1 output: status; missing_fields[]; flags[{code,message}]; validated_request */
export function validateStep1Output(o) {
  const errs = checkOutputKeys(1, o);
  if (errs.length) return errs;
  if (!['passed', 'returned'].includes(o.status)) errs.push('status must be passed|returned');
  if (!Array.isArray(o.missing_fields) || !o.missing_fields.every((f) => typeof f === 'string')) errs.push('missing_fields must be string[]');
  if (!Array.isArray(o.flags) || !o.flags.every((f) => isPlainObject(f) && typeof f.code === 'string' && typeof f.message === 'string')) errs.push('flags must be [{code,message}]');
  if (o.status === 'passed' && !isPlainObject(o.validated_request)) errs.push('validated_request required when passed');
  if (o.status === 'returned' && o.validated_request !== null) errs.push('validated_request must be null when returned');
  if (o.status === 'passed' && o.missing_fields.length) errs.push('passed output cannot list missing_fields');
  if (o.status === 'returned' && !o.missing_fields.length) errs.push('returned output must list missing_fields');
  return errs;
}
