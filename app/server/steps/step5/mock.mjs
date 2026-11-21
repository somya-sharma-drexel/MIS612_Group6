// Deterministic Mock responder for Step 5 (no key, no web). Picks catalog channels by type and writes a pay-effect
// note from C4. Code re-validates every fee_ref and computes C5 / applicant ranges itself.
export function step5MockResponder() {
  return (envelope) => {
    const cat = envelope.inputs?.catalog ?? [];
    const prefer = ['CH-CAREERS', 'CH-INDEED-FREE', 'CH-LINKEDIN-FREE', 'CH-LINKEDIN-PROMOTED', 'CH-HANDSHAKE', 'CH-REFERRAL'];
    const picks = prefer.filter((f) => cat.some((c) => c.fee_ref === f)).slice(0, 4);
    const c4 = envelope.inputs?.c4_budget_gap_pct;
    const note = typeof c4 !== 'number' ? 'Budget position vs market is unknown.'
      : c4 < -10 ? `The budget midpoint is ${c4.toFixed(1)}% below the BLS median, which may reduce applicant volume and acceptance; consider the higher-volume channels or a compensation review.`
      : c4 > 10 ? `The budget midpoint is ${c4.toFixed(1)}% above the BLS median, which should support applicant volume.`
      : `The budget midpoint is within 10% of the BLS median (${c4.toFixed(1)}%), so pay is not expected to limit applicant volume.`;
    return { output: { channels: picks.map((fee_ref) => ({ fee_ref, rationale: `Reaches ${envelope.inputs.level_bucket}-level ${envelope.inputs.title} talent in ${envelope.inputs.location} at the configured cost.` })), pay_effect_note: note } };
  };
}
