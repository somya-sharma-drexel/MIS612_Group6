// Pricing is CONFIGURATION with an effective date (Section 12, Decision O4 CONFIGURABLE). No real-provider price is
// shipped: any unverified row must be labelled unverified until checked against the provider, so none is invented.
export const PRICING_VERSION = 'pricing-2026-11-09';

export const PRICING = Object.freeze({
  'mock-1': Object.freeze({ input_per_mtok: 0, output_per_mtok: 0, effective_date: '2026-11-09', verified: true }),
});

/** @returns {{cost:number, priced:boolean, version:string}} priced=false => model has no price row (cost recorded as 0, flagged in log) */
export function costFor(model, usage) {
  const row = PRICING[model];
  if (!row) return { cost: 0, priced: false, version: PRICING_VERSION };
  const cost = (usage.input_tokens * row.input_per_mtok + usage.output_tokens * row.output_per_mtok) / 1_000_000;
  return { cost, priced: true, version: PRICING_VERSION };
}
