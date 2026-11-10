// Real-provider adapter boundary (Section 24.2). Vendor-specific request formats, tool-call formats and auth stay
// HERE and never leak into core contracts. In Handoff A these adapters are INTENTIONALLY NOT IMPLEMENTED:
// no live provider has been verified (Section 14A.8) and no provider key/ownership exists yet (Decision D2 OPEN).
// They honor the same interface so Member 2/3 or a later block can fill them in without touching the core.
import { ProviderError } from './errors.mjs';

export function createUnimplementedProvider(name, getKey) {
  return {
    name,
    verified: false,
    async call() {
      if (!getKey()) throw new ProviderError('NO_API_KEY', `No ${name} API key is configured on the server.`, { retryable: false });
      throw new ProviderError('PROVIDER_NOT_IMPLEMENTED', `The ${name} adapter is not implemented in Handoff A (UNVERIFIED). Use mock mode.`, { retryable: false });
    },
  };
}
