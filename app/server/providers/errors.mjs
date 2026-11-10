// Provider-neutral error type. `retryable` = automatic technical retry allowed (up to 2, Section 21.11).
// No-credit/quota and not-implemented errors are not retryable (14A.6: stop after one attempt).
export class ProviderError extends Error {
  constructor(code, message, { retryable = true, usage = null } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
    this.retryable = retryable;
    this.usage = usage; // billable usage that accrued even though the call failed (14A.6)
  }
}
