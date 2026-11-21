// Step 3 - Job Description Writer (Member 2). No web. Code LOCKS title, pay range, required/preferred skill sets,
// work mode and location (Section 7, 21.4); any agent attempt to change them is rejected and logged (G1).
// On a revision (Step 4 'revise'), the latest Step 4 fixes are passed to the writer (3<->4 loop, Section 6.3).
import { checkOutputKeys, isPlainObject, isNumericObject } from '../../../contracts/index.mjs';
import { SchemaError } from '../../orchestrator/errors.mjs';

export const STEP3_INSTRUCTION_KB = 'KB-AGT-03-v1';
const strArr = (a) => Array.isArray(a) && a.every((x) => typeof x === 'string');

export function validateStep3Output(o) {
  const errs = checkOutputKeys(3, o);
  if (errs.length) return errs;
  for (const k of ['title', 'summary', 'work_mode', 'location', 'eeo_statement']) if (typeof o[k] !== 'string' || !o[k].trim()) errs.push(`${k} must be a non-empty string`);
  for (const k of ['responsibilities', 'required', 'preferred', 'questions_for_humans']) if (!strArr(o[k])) errs.push(`${k} must be string[]`);
  if (!isPlainObject(o.pay_range) || !isNumericObject(o.pay_range.min) || !isNumericObject(o.pay_range.max)) errs.push('pay_range must be {min{value,ref}, max{value,ref}}');
  else if (o.pay_range.max.value < o.pay_range.min.value) errs.push('pay_range.max must be >= min');
  if (Array.isArray(o.responsibilities) && o.responsibilities.length < 3) errs.push('responsibilities needs at least 3 items');
  return errs;
}

/** The locked part of the posting, derived from the validated request (approved pay range = request budget). */
export function lockedFields(vr) {
  return {
    title: vr.title,
    pay_range: { min: { value: vr.budget_min, ref: 'REQ.budget_min' }, max: { value: vr.budget_max, ref: 'REQ.budget_max' } },
    required: [...vr.required_skills],
    preferred: [...vr.preferred_skills],
    work_mode: vr.work_mode,
    location: `${vr.location.city}, ${vr.location.state}`,
  };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const plain = (v) => (isPlainObject(v) && 'value' in v ? v.value : v);

export function createStep3() {
  return {
    step: 3,
    agent: 'Job description writer',
    instructionKb: STEP3_INSTRUCTION_KB,
    kbRefs: ['KB-REQ-v1', 'KB-COMP-v1'],
    validateOutput: validateStep3Output,

    async run(ctx) {
      const vr = ctx.upstream(1)?.validated_request;
      if (!vr) throw new SchemaError(['Step 1 validated_request is not available']);
      const locked = lockedFields(vr);
      const review = ctx.revision > 1 ? ctx.latestResult(4) : null;
      const fixes = review?.output?.fixes ?? [];
      const previous = ctx.revision > 1 ? ctx.latestResult(3)?.output ?? null : null;

      const resp = await ctx.callModel({
        request: vr,
        inputs: { locked, posting_revision: ctx.revision, step4_fixes: fixes, previous_posting: previous, ...(ctx.validationErrors ? { previous_validation_errors: ctx.validationErrors } : {}) },
      });
      const m = resp.output ?? {};

      // G1: the lock wins. Detect and log any attempt to change a locked field.
      const breaches = [];
      for (const k of ['title', 'required', 'preferred', 'work_mode', 'location']) if (k in m && !same(m[k], locked[k])) breaches.push({ field: k, attempted: m[k] });
      if ('pay_range' in m) {
        const a = { min: plain(m.pay_range?.min), max: plain(m.pay_range?.max) };
        if (a.min !== locked.pay_range.min.value || a.max !== locked.pay_range.max.value) breaches.push({ field: 'pay_range', attempted: a });
      }

      const questions = strArr(m.questions_for_humans) ? [...m.questions_for_humans] : [];
      if (breaches.length) questions.push(`Writer attempted to change locked field(s) ${breaches.map((b) => b.field).join(', ')}; change rejected. Locked fields change only through a Step 9 decision.`);
      const output = {
        title: locked.title,
        summary: m.summary,
        responsibilities: m.responsibilities,
        required: locked.required,
        preferred: locked.preferred,
        pay_range: locked.pay_range,
        work_mode: locked.work_mode,
        location: locked.location,
        eeo_statement: m.eeo_statement,
        questions_for_humans: questions,
      };
      return {
        output,
        flags_raised: breaches.length ? [{ code: 'LOCK_BREACH_REJECTED', message: `Step 3 lock rejected change to: ${breaches.map((b) => b.field).join(', ')}.` }] : [],
        summary: `Posting draft revision ${ctx.revision}${fixes.length ? ` applying ${fixes.length} Step 4 fix(es)` : ''}${breaches.length ? `; lock rejected ${breaches.length} change(s)` : ''}.`,
        retrieved: { posting_revision: ctx.revision, step4_fixes_received: fixes.length, lock_breaches: breaches },
      };
    },
  };
}
