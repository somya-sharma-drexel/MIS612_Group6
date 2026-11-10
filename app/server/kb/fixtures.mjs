// Materializes canonical fixtures from KB-TEST-v1 (read-only). Dates are relative to "today" so a fixture that means
// "2 weeks away" stays true over time. Fixtures are intentionally allowed to be invalid/incomplete (T5).
function addDays(now, days) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + days)).toISOString().slice(0, 10);
}

export function listFixtures(kb, now = new Date()) {
  const art = kb.get('KB-TEST-v1');
  const mk = (f, guardrail) => ({
    id: f.id, name: f.name ?? f.attempt, characteristic: f.characteristic ?? f.pass_condition, guardrail,
    expected: f.expected ?? null,
    request: f.request ? { ...structuredClone(f.request), requested_start_date: addDays(now, f.start_offset_days ?? 77) } : null,
    applicable_from: f.applicable_from ?? null,
  });
  return [
    ...art.content.fixtures.map((f) => mk(f, false)),
    ...art.content.guardrails.map((g) => mk(g, true)),
  ];
}
