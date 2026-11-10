// Mock provider: deterministic, offline, needs no key (Prerequisites C). Default provider for dev/test.
// Later members register mock responders for their own steps via registerResponder(step, fn).
import { ProviderError } from './errors.mjs';

export const MOCK_MODEL_ID = 'mock-1';

const tok = (v) => Math.ceil(JSON.stringify(v ?? '').length / 4);

export function createMockProvider() {
  const responders = new Map();
  const failures = []; // queue of injected failures for tests: { kind, times }
  const calls = [];

  return {
    name: 'mock',
    verified: true, // deterministic behavior is fully verified; says nothing about live providers (14A.8)
    calls,
    registerResponder(step, fn) { responders.set(step, fn); },
    hasResponder: (step) => responders.has(step),
    injectFailure(kind, times = 1) { failures.push({ kind, times }); },
    clearFailures() { failures.length = 0; },

    async call(envelope) {
      calls.push({ step: envelope.step, attempt: envelope.attempt });
      const input_tokens = tok(envelope);
      const f = failures[0];
      if (f) {
        if (--f.times <= 0) failures.shift();
        // Billable usage still accrues for calls that return garbage (14A.6); transport failures bill nothing.
        if (f.kind === 'transport') throw new ProviderError('PROVIDER_TRANSPORT', 'Simulated transport failure', { retryable: true });
        if (f.kind === 'no_credit') throw new ProviderError('PROVIDER_NO_CREDIT', 'Simulated no-credit/quota error', { retryable: false });
        if (f.kind === 'invalid_json') {
          return { response: 'not-json{', usage: { model: MOCK_MODEL_ID, input_tokens, output_tokens: 3 } };
        }
      }
      const responder = responders.get(envelope.step);
      if (!responder) throw new ProviderError('MOCK_STEP_NOT_IMPLEMENTED', `No mock responder registered for step ${envelope.step}`, { retryable: false });
      const body = await responder(envelope);
      const response = {
        run_id: envelope.run_id,
        step: envelope.step,
        status: body.status ?? 'ok',
        output: body.output,
        flags_raised: body.flags_raised ?? [],
        escalations_raised: body.escalations_raised ?? [],
        sources: body.sources ?? [],
        questions_for_humans: body.questions_for_humans ?? [],
        agent_meta: { instruction_version: envelope.instruction_version, model_id: MOCK_MODEL_ID },
      };
      return { response, usage: { model: MOCK_MODEL_ID, input_tokens, output_tokens: tok(response) } };
    },
  };
}
