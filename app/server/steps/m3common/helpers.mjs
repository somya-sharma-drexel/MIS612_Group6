// Shared helpers for Member 3 (Steps 6-9), analogous to m2common. Pure functions and small ctx helpers only.
import { isKbId, isReqRef, isSourceId, isCalcId } from '../../../contracts/index.mjs';
import { SchemaError } from '../../orchestrator/errors.mjs';
import { screenScope } from '../step1/scope.mjs';

export const obj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
export const text = v => typeof v === 'string' && v.trim().length > 0;
export const number = v => typeof v === 'number' && Number.isFinite(v);
export const numeric = (value,ref) => ({value,ref});
export const numberValue = v => number(v) ? v : obj(v) && number(v.value) ? v.value : NaN;
export const arr = (v,p) => Array.isArray(v) && v.every(p);
export const ref = v => isReqRef(v) || isKbId(v) || isSourceId(v) || isCalcId(v);

export function enforcePlanningScope(ctx, output) {
  // This established process title is not the name of an applicant.
  const scoped = JSON.parse(JSON.stringify(output).replace(/\bCandidate Experience Survey\b/g, 'Experience survey'));
  const { violation, reasons } = screenScope(scoped);
  if (violation) ctx.kill('K3', 'Generated plan may contain individual candidate material.', { reasons });
}

// Plain numbers become traceable numeric objects (Section 8.2); agent-supplied objects must cite a known ref.
export function traced(ctx, v, defaultRef, request, label) {
  if (obj(v)) {
    if (!number(v.value) || typeof v.ref !== 'string' || !knownRef(ctx, v.ref, request)) {
      throw new SchemaError([`${label} cites an unknown or invalid reference`]);
    }
    return { value: v.value, ref: v.ref };
  }
  return numeric(numberValue(v), defaultRef);
}

export function knownRef(ctx, value, request) {
  if (isKbId(value)) return ctx.kb.has(value);
  if (isSourceId(value)) return ctx.registeredSources().some(s => s.source_id === value);
  if (isCalcId(value)) return ctx.calculations().some(c => c.calc_id === value);
  if (!isReqRef(value)) return false;
  return value.split('.').slice(1).reduce((current, key) => current?.[key], request) != null;
}

export const required = (ctx,steps) => Object.fromEntries(steps.map(s=>{const v=ctx.upstream(s);if(!v) throw new Error(`UPSTREAM_MISSING: accepted Step ${s} required`);return [s,v];}));
export const agentDef = (step,name,kbRefs,validate,run) => ({step,agent:name,instructionKb:`KB-AGT-0${step}-v1`,kbRefs,validateOutput:validate,run});
