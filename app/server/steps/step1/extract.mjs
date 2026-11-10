// Plain-English prefill (Section 14A.3). Extraction is OUTSIDE Steps 1-10. It never auto-submits, never guesses
// missing values and is screened for candidate-person scope before any model call. Handoff A ships only the
// deterministic basic extractor (no model call), so extraction usage is zero and logged separately.
import { screenScope } from './scope.mjs';

const money = (s) => {
  const t = s.replace(/[$,\s]/g, '').toLowerCase();
  return t.endsWith('k') ? Number(t.slice(0, -1)) * 1000 : Number(t);
};

export function extractFromText(text, fieldNames) {
  const scope = screenScope({ text });
  if (scope.violation) return { screened_out: true, reasons: scope.reasons, prefill: {}, unfilled: fieldNames };

  const t = String(text ?? '');
  const p = {};
  let m;
  if ((m = /\b(?:hire|hiring|need|seeking|looking for)\s+(?:a|an|the)?\s*([A-Za-z][A-Za-z /&-]{2,50}?)(?=\s+(?:in|to|for|at|who|with|on)\b|[,.]|$)/i.exec(t))) p.title = m[1].trim();
  if ((m = /\b(entry[- ]level|junior|mid[- ]level|senior|lead|principal|staff)\b/i.exec(t))) p.level = m[1].replace(/\s+/g, ' ').replace(/^./, (c) => c.toUpperCase());
  if ((m = /\b(remote|hybrid|on-?site)\b/i.exec(t))) p.work_mode = m[1].toLowerCase().replace('-', '');
  if ((m = /\bin\s+([A-Z][A-Za-z.' -]{1,30}),\s*([A-Z]{2})\b/.exec(t))) p.location = { city: m[1].trim(), state: m[2] };
  if ((m = /\$?\s?(\d{2,3}(?:,\d{3})|\d{2,3}\s?k)\s*(?:-|to|–|—)\s*\$?\s?(\d{2,3}(?:,\d{3})|\d{2,3}\s?k)/i.exec(t))) { p.budget_min = money(m[1]); p.budget_max = money(m[2]); }
  if ((m = /\b(\d{1,3})\s+(?:hires?|openings?|positions?|headcount)\b/i.exec(t))) p.headcount = Number(m[1]);
  if ((m = /\b(\d{4}-\d{2}-\d{2})\b/.exec(t))) p.requested_start_date = m[1];
  if ((m = /\bskills?\s*(?:in|include|including|:)\s*([^.;\n]+)/i.exec(t))) p.required_skills = m[1].split(/,|\band\b/).map((s) => s.trim()).filter(Boolean);
  if ((m = /\b(?:in|for)\s+the\s+([A-Z][A-Za-z &]+?)\s+(?:department|team)\b/.exec(t))) p.department = m[1].trim();

  const unfilled = fieldNames.filter((f) => !(f in p));
  return { screened_out: false, reasons: [], prefill: p, unfilled };
}
