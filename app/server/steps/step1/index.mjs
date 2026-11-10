// Step 1 - Intake (Member 1). No web, no persistence access: it returns JSON and the orchestrator commits.
// Order of operations (Section 7, 14A.3, 21.4):
//   1. Candidate-person scope screen BEFORE any model call (K3 / G4).
//   2. Model call through the provider adapter (schema-validated envelope).
//   3. Deterministic code validation is AUTHORITATIVE for required fields and the <4-week start flag.
//   4. Return passed (validated_request) or returned (missing_fields) - Step 2 is never invoked from here.
import { validateStep1Output } from '../../../contracts/index.mjs';
import { validateRequest } from './validate.mjs';
import { screenScope } from './scope.mjs';
import { SchemaError } from '../../orchestrator/errors.mjs';

export const STEP1_INSTRUCTION_KB = 'KB-AGT-01-v1';

export function createStep1() {
  return {
    step: 1,
    agent: 'Intake',
    instructionKb: STEP1_INSTRUCTION_KB,
    kbRefs: ['KB-REQ-v1'],
    validateOutput: validateStep1Output,

    async run(ctx) {
      const kbReq = ctx.kb.get('KB-REQ-v1');

      const scope = screenScope(ctx.request);
      if (scope.violation) {
        ctx.kill('K3', 'Request content appears to name, describe or ask to evaluate an individual as a candidate. Stopped for human review; no candidate-related processing was performed.', { scope_reasons: scope.reasons });
      }

      const response = await ctx.callModel({ request: ctx.request, inputs: { kb_req_fields: kbReq.content.fields.map((f) => f.name) } });
      const modelErrs = validateStep1Output(response.output);
      if (modelErrs.length) throw new SchemaError(modelErrs.map((e) => `model output: ${e}`));

      const code = validateRequest(ctx.request, kbReq, ctx.now);
      const output = { status: code.status, missing_fields: code.missing_fields, flags: code.flags, validated_request: code.validated_request };
      const modelAgrees = response.output.status === code.status;
      return {
        output,
        flags_raised: code.status === 'passed' ? code.flags.filter((f) => f.code === 'START_DATE_SOON') : [],
        summary: code.status === 'passed'
          ? `Intake passed${code.flags.length ? ` with flag(s): ${code.flags.map((f) => f.code).join(', ')}` : ''}.`
          : `Intake returned; missing/invalid: ${code.missing_fields.join(', ')}.`,
        retrieved: { code_validation_authoritative: true, model_agreed_with_code: modelAgrees },
      };
    },
  };
}

/** Mock responder for Step 1: a deterministic stand-in for the model. Code re-validates regardless. */
export function step1MockResponder(kb) {
  return (envelope) => {
    const kbReq = kb.get('KB-REQ-v1');
    const r = validateRequest(envelope.request, kbReq, new Date());
    return { output: { status: r.status, missing_fields: r.missing_fields, flags: r.flags, validated_request: r.validated_request } };
  };
}
