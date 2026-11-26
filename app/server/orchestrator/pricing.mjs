// Pricing is CONFIGURATION with an effective date (Section 12, Decision O4 CONFIGURABLE). A row marked `verified: false` still
// produces a cost estimate, but every audit entry that used it carries PRICING_UNVERIFIED until someone checks the vendor's
// price list. No OpenAI row is shipped: no price is known here, so those runs record cost 0 and are flagged PRICING_UNVERIFIED.
export const PRICING_VERSION = 'pricing-2026-11-26';

const unverified = (input, output, note) => Object.freeze({ input_per_mtok: input, output_per_mtok: output, effective_date: '2026-11-03', verified: false, note });
const CACHED = 'Copied from the Claude API reference cached 2026-11-03 (standard rate, prompts up to 100K tokens). Verify against the vendor price list before reporting measured cost.';

export const PRICING = Object.freeze({
  'mock-1': Object.freeze({ input_per_mtok: 0, output_per_mtok: 0, effective_date: '2026-11-09', verified: true }),
  'claude-opus-5-5': unverified(4, 20, CACHED),
  'claude-sonnet-5-5': unverified(2, 10, CACHED),
  'claude-haiku-5-5': unverified(0.1, 0.5, CACHED),
});

/** @returns {{cost:number, priced:boolean, version:string}} priced=true only for VERIFIED rows; an unverified row still estimates cost. */
export function costFor(model, usage) {
  const row = PRICING[model];
  if (!row) return { cost: 0, priced: false, version: PRICING_VERSION };
  const cost = (usage.input_tokens * row.input_per_mtok + usage.output_tokens * row.output_per_mtok) / 1_000_000;
  return { cost, priced: row.verified === true, version: PRICING_VERSION };
}
