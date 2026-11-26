// Shared HTTPS plumbing for the real-provider adapters (zero npm packages: Node's built-in fetch). Vendor-specific request and
// response shapes live in anthropic.mjs / openai.mjs; this file only posts JSON, enforces a timeout and classifies failures
// into the provider-neutral ProviderError the orchestrator understands (Section 21.11, 14A.6).
import { ProviderError } from './errors.mjs';

/** Never let a vendor message carry anything key-shaped into logs or the run record. */
const scrub = (s) => String(s ?? '').replace(/\b(?:sk|key|sess)[-_A-Za-z0-9*.]{6,}/gi, '[REDACTED]').replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]').slice(0, 300);

export async function postJson({ url, headers, body, timeoutMs, fetchImpl = globalThis.fetch, vendor }) {
  let res;
  try {
    res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    const timedOut = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    throw new ProviderError(timedOut ? 'PROVIDER_TIMEOUT' : 'PROVIDER_TRANSPORT', `The ${vendor} request ${timedOut ? 'timed out' : 'could not be completed'}.`, { retryable: true });
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, ok: res.ok, json, text, headers: res.headers };
}

/**
 * Map an HTTP failure to a ProviderError.
 *  401/403  -> PROVIDER_AUTH_FAILED (no retry)         402 / credit or quota wording -> PROVIDER_NO_CREDIT (one attempt, 14A.6)
 *  429      -> PROVIDER_RATE_LIMIT (retry) unless it is a spend/quota cap                 404 -> PROVIDER_MODEL_UNAVAILABLE
 *  400/413/422 -> PROVIDER_BAD_REQUEST                  >=500 / 529 -> PROVIDER_UNAVAILABLE (retry)
 */
export function classifyHttpError(vendor, r) {
  const msg = r.json?.error?.message ?? r.json?.message ?? r.text ?? '';
  const code = String(r.json?.error?.code ?? r.json?.error?.type ?? '');
  const creditWords = /credit|billing|balance|quota|insufficient|spend|payment|usage limit|monthly|regain access/i;
  // Vendor error codes that mean "money/limit exhausted, retrying will not help" (OpenAI: credit_balance_exhausted, insufficient_quota,
  // organization_spend_limit_exceeded, project_spend_limit_exceeded, organization_usage_limit_exceeded).
  const creditCodes = /credit_balance|insufficient_quota|spend_limit|usage_limit|billing/i;
  const E = (c, m, retryable) => new ProviderError(c, m, { retryable });
  if (r.status === 401 || r.status === 403) return E('PROVIDER_AUTH_FAILED', `The ${vendor} API key was rejected. Check that the key is valid and has access.`, false);
  if (r.status === 402 || (r.status === 429 && (creditCodes.test(code) || creditWords.test(msg))) || (r.status === 400 && creditWords.test(msg))) {
    return E('PROVIDER_NO_CREDIT', `The ${vendor} account has no usable credit or has reached a spend limit. Add credit, then retry the failed step.`, false);
  }
  if (r.status === 429) return E('PROVIDER_RATE_LIMIT', `The ${vendor} API rate limit was reached.`, true);
  if (r.status === 404) return E('PROVIDER_MODEL_UNAVAILABLE', `The ${vendor} model was not found or is not available to this account (${scrub(msg)}).`, false);
  if (r.status === 400 || r.status === 413 || r.status === 422) return E('PROVIDER_BAD_REQUEST', `The ${vendor} API rejected the request: ${scrub(msg)}`, false);
  if (r.status >= 500) return E('PROVIDER_UNAVAILABLE', `The ${vendor} service is unavailable or overloaded (HTTP ${r.status}).`, true);
  return E('PROVIDER_ERROR', `The ${vendor} API returned HTTP ${r.status}: ${scrub(msg)}`, false);
}
