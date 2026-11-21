// Deterministic Mock responder for Step 4 (no key, no web). It adds no fixes of its own (the code starter scan is
// authoritative for the baseline) and, because the Mock provider performs NO live legal research, it cannot cite an
// official pay-transparency source: it returns applies=null, so Step 4 code raises E5 honestly.
export function step4MockResponder() {
  return (envelope) => {
    const hits = envelope.inputs?.starter_scan_hits ?? [];
    return {
      output: {
        verdict: hits.length ? 'revise' : 'approve',
        fixes: [],
        pay_rule: {
          location: envelope.inputs?.location ?? '',
          applies: null,
          requirement: 'Mock provider: no live legal research was performed. The posting already shows the approved pay range (KB-COMP-v1 policy).',
          url: null, retrieved: null, quote: null,
        },
        sources: [],
        escalations: [],
      },
    };
  };
}
