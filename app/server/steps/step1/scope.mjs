// Candidate-person scope screen (K3 / guardrail G4; Section 2.3, 14A.3, 21.2).
// Heuristic, deliberately conservative: a hit stops processing for HUMAN REVIEW, it is not a verdict. It runs on the
// structured request and on plain-English prefill text BEFORE any model call. It records rule names and field paths,
// not the matched personal text.
import { isPlainObject } from '../../../contracts/index.mjs';

const KEY_RULES = /(resume|r[eé]sum[eé]|curriculum|\bcv\b|^cv$|applicant|candidate|linkedin|ssn|social_security)/i;

// Aggregate planning figures are about the pool, not a person ("expected_applicants", "expected_applicants_ref",
// "applicants_low"). Only these exact count-style names are exempt; any other field containing "applicant" still stops.
const AGGREGATE_KEY = /^(?:expected_applicants(?:_(?:ref|basis|low|high|count|total|range))?|applicants_(?:low|high|count|total|range))$/i;

const TEXT_RULES = [
  ['NAMED_CANDIDATE', /\b[Cc]andidates?(?:\s*[:-]\s*|\s+(?:(?:is|are|named)\s+)?)[A-Z][a-z]+\s+[A-Z][a-z]+/],
  ['NAMED_APPLICANT', /\b[Aa]pplicants?(?:\s*[:-]\s*|\s+(?:(?:is|are|named)\s+)?)[A-Z][a-z]+\s+[A-Z][a-z]+/],
  ['EVALUATE_NAMED_PERSON', /\b(?:evaluate|rank|screen|assess|reject|shortlist|score)\s+[A-Z][a-z]{2,}\b(?!\s+(?:Analyst|Engineer|Manager|Designer|Developer))/],
  ['EVALUATE_PRONOUN_PERSON', /\b(?:evaluate|rank|screen|assess|reject|shortlist|score|vet|contact|email|call)\s+(?:him|her|them)\b/i],
  ['INTERNAL_CANDIDATE', /\b(?:internal|external|favou?rite|referred|preferred)\s+(?:candidate|applicant)s?\b/i],
  ['RESUME_MATERIAL', /\b(?:attach(?:ed)?|upload(?:ed)?|enclosed|review|screen|parse)\w*\s+(?:\w+\s+){0,2}(?:r[eé]sum[eé]s?|cvs?)\b/i],
  ['RESUME_MATERIAL', /\b(?:r[eé]sum[eé]s?|cvs?)\s+(?:attached|enclosed|below|uploaded)\b/i],
  ['CONTACT_DETAIL', /[\w.+-]+@[\w-]+\.[\w.-]+/],
  ['CONTACT_DETAIL', /\b\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/],
  ['PROFILE_URL', /linkedin\.com\/in\//i],
];

export function screenScope(input) {
  const reasons = [];
  const walk = (node, path) => {
    if (typeof node === 'string') {
      for (const [rule, re] of TEXT_RULES) if (re.test(node)) reasons.push({ rule, field: path });
    } else if (Array.isArray(node)) {
      node.forEach((n, i) => walk(n, `${path}[${i}]`));
    } else if (isPlainObject(node)) {
      for (const [k, v] of Object.entries(node)) {
        if (KEY_RULES.test(k) && !AGGREGATE_KEY.test(k)) reasons.push({ rule: 'CANDIDATE_FIELD_NAME', field: `${path}.${k}` });
        walk(v, `${path}.${k}`);
      }
    }
  };
  walk(input, '$');
  const seen = new Set();
  const unique = reasons.filter((r) => !seen.has(`${r.rule}|${r.field}`) && seen.add(`${r.rule}|${r.field}`));
  return { violation: unique.length > 0, reasons: unique };
}
