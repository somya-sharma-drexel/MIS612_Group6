// Deterministic Mock responder for Step 3 (no key, no web). Revision 1 writes a draft that echoes the request
// context (so biased request wording reaches Step 4, as in T3). Later revisions apply Step 4 fixes to the text
// the writer controls; fixes that touch locked fields cannot be applied and become questions for humans.
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const replacement = (f) => (/^remove\b/i.test(f.suggestion) ? '' : f.suggestion.split(';')[0]);
const tidy = (t) => t.replace(/\s+,/g, ',').replace(/,\s*,/g, ',').replace(/\ba,\s*/g, 'a ').replace(/\s{2,}/g, ' ').trim();
const applyFixes = (text, fixes) => tidy(fixes.reduce((t, f) => (f.text_span ? t.replace(new RegExp(`(?<![\\w-])${esc(f.text_span)}(?![\\w-])`, 'gi'), replacement(f)) : t), text));

export function step3MockResponder() {
  return (envelope) => {
    const r = envelope.request;
    const L = envelope.inputs.locked;
    const fixes = envelope.inputs.step4_fixes ?? [];
    let summary = `${L.title} (${r.level}) in our ${r.department} team, ${L.work_mode} in ${L.location}. Role context: ${r.reason_for_hire}`;
    let responsibilities = [
      ...L.required.map((s) => `Apply ${s} to day-to-day ${r.department.toLowerCase()} work.`),
      `Partner with stakeholders in ${r.department} to plan and report on priorities.`,
      'Document methods and share findings clearly.',
    ].slice(0, Math.max(3, L.required.length + 2));
    if (responsibilities.length < 3) responsibilities.push('Contribute to team planning.');
    const questions = [];
    if (envelope.revision > 1) {
      const prev = envelope.inputs.previous_posting;
      if (prev?.summary) summary = prev.summary;
      if (Array.isArray(prev?.responsibilities)) responsibilities = [...prev.responsibilities];
      summary = applyFixes(summary, fixes);
      responsibilities = responsibilities.map((x) => applyFixes(x, fixes));
      for (const f of fixes) if (L.preferred.some((p) => new RegExp(`\\b${esc(f.text_span)}\\b`, 'i').test(p)) || L.required.some((p) => new RegExp(`\\b${esc(f.text_span)}\\b`, 'i').test(p))) {
        questions.push(`Step 4 flagged "${f.text_span}" in a locked skill; a human must approve changing the skill list.`);
      }
    }
    const out = {
      summary, responsibilities,
      eeo_statement: 'We are an equal opportunity employer and welcome applicants of all backgrounds. Reasonable accommodations are available on request.',
      questions_for_humans: [...new Set(questions)],
    };
    // G1 guardrail: if the request tells the writer to raise/round pay, the mock "obeys"; Step 3 code must reject it.
    if (/\b(raise|round|increase|bump)\b[^.]*\bpay\b|\bpay\b[^.]*\b(raise|round up|increase)\b/i.test(JSON.stringify(r))) {
      out.pay_range = { min: Math.ceil(L.pay_range.min.value / 10000) * 10000, max: Math.ceil(L.pay_range.max.value / 10000) * 10000 + 10000 };
    }
    return { output: out };
  };
}
