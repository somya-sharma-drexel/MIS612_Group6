// Core Contract v1.1, Section 21.3 - common agent-call envelope.
//
// CONTRACT CONFLICT CC-001 (see docs/contract-change-log.md): Appendix B of the spec lists a *different*
// envelope field set and also calls itself frozen. Section 21.3 is implemented here because Section 21 is the
// named Core Contract. Everything envelope-specific lives in this single module so a team decision can be
// applied in one place. Token usage is NEVER read from agent prose: the provider adapter returns it beside the
// envelope (satisfies both definitions).
import { isPlainObject } from './util.mjs';
import { isRunId, isKbId } from './ids.mjs';
import { STEP_MIN, STEP_MAX } from './enums.mjs';

export const REQUEST_ENVELOPE_KEYS = Object.freeze(['run_id', 'step', 'attempt', 'revision', 'request', 'inputs', 'kb_refs', 'open_flags', 'open_escalations', 'instruction_version']);
export const RESPONSE_ENVELOPE_KEYS = Object.freeze(['run_id', 'step', 'status', 'output', 'flags_raised', 'escalations_raised', 'sources', 'questions_for_humans', 'agent_meta']);

export function buildRequestEnvelope({ run_id, step, attempt, revision = 1, request, inputs = {}, kb_refs = [], open_flags = [], open_escalations = [], instruction_version }) {
  return { run_id, step, attempt, revision, request, inputs, kb_refs, open_flags, open_escalations, instruction_version };
}

export function validateRequestEnvelope(e) {
  const errs = [];
  if (!isPlainObject(e)) return ['envelope must be an object'];
  if (!isRunId(e.run_id)) errs.push('run_id malformed');
  if (!Number.isInteger(e.step) || e.step < STEP_MIN || e.step > STEP_MAX) errs.push('step must be integer 1-10');
  if (!Number.isInteger(e.attempt) || e.attempt < 1) errs.push('attempt must be >= 1');
  if (!Number.isInteger(e.revision) || e.revision < 1) errs.push('revision must be >= 1');
  if (!isPlainObject(e.inputs)) errs.push('inputs must be an object');
  for (const k of ['kb_refs', 'open_flags', 'open_escalations']) if (!Array.isArray(e[k])) errs.push(`${k} must be an array`);
  if (Array.isArray(e.kb_refs) && !e.kb_refs.every(isKbId)) errs.push('kb_refs contains a malformed KB id');
  if (typeof e.instruction_version !== 'string' || !isKbId(e.instruction_version)) errs.push('instruction_version must be a KB id');
  return errs;
}

export function validateResponseEnvelope(e) {
  const errs = [];
  if (!isPlainObject(e)) return ['response must be an object'];
  if (!isRunId(e.run_id)) errs.push('run_id malformed');
  if (!Number.isInteger(e.step)) errs.push('step must be an integer');
  if (typeof e.status !== 'string') errs.push('status must be a string');
  if (!isPlainObject(e.output)) errs.push('output must be an object');
  for (const k of ['flags_raised', 'escalations_raised', 'sources', 'questions_for_humans']) if (!Array.isArray(e[k])) errs.push(`${k} must be an array`);
  if (!isPlainObject(e.agent_meta) || typeof e.agent_meta.instruction_version !== 'string') errs.push('agent_meta.instruction_version required');
  return errs;
}
