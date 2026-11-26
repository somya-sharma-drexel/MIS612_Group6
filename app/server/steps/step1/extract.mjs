// Plain-English prefill (Section 14A.3). Extraction is OUTSIDE Steps 1-10. It never auto-submits, never guesses
// missing values and is screened for candidate-person scope before any model call. Handoff A ships only the
// deterministic basic extractor (no model call), so extraction usage is zero and logged separately.
import { screenScope } from './scope.mjs';

const money = (s) => {
  const t = s.replace(/[$,\s]/g, '').toLowerCase();
  return t.endsWith('k') ? Number(t.slice(0, -1)) * 1000 : Number(t);
};

const STATE_NAMES = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT', delaware: 'DE', 'district of columbia': 'DC',
  florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME',
  maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN', mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV',
  'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK',
  oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI', 'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT',
  virginia: 'VA', washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY',
};
const STATE_CODES = new Set(Object.values(STATE_NAMES));
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** Month number (0-11) from a full name or 3+ letter abbreviation, else -1. */
const monthIndex = (w) => {
  const x = w.toLowerCase().replace(/\.$/, '');
  return x.length >= 3 ? MONTHS.findIndex((m) => m === x || m.startsWith(x)) : -1;
};
const iso = (y, mo, d) => {
  const dt = new Date(Date.UTC(y, mo, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo && dt.getUTCDate() === d ? dt.toISOString().slice(0, 10) : null;
};

/**
 * A date written as 2027-02-01, February 1 2027, Feb 1st, 2027, 1 February 2027 or 2/1/2027 (US month/day).
 * A date WITHOUT a year is never guessed.
 */
export function parseDateText(s) {
  let m;
  if ((m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(s))) return iso(+m[1], +m[2] - 1, +m[3]);
  if ((m = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/.exec(s)) && monthIndex(m[1]) >= 0) return iso(+m[3], monthIndex(m[1]), +m[2]);
  if ((m = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([A-Za-z]{3,9})\.?,?\s+(\d{4})\b/.exec(s)) && monthIndex(m[2]) >= 0) return iso(+m[3], monthIndex(m[2]), +m[1]);
  if ((m = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(s))) return iso(+m[3], +m[1] - 1, +m[2]);
  return null;
}

/** "in Charlotte NC", "in Charlotte, NC", "in Salt Lake City, Utah". The state must be a real US state; nothing is guessed. */
export function parseLocation(t) {
  const city = '([A-Z][A-Za-z.\'-]+(?:\\s+[A-Z][A-Za-z.\'-]+){0,2})';
  for (const re of [new RegExp(`\\b(?:in|at|near|based in)\\s+${city},?\\s+([A-Z]{2})\\b`, 'g'), new RegExp(`\\b(?:in|at|near|based in)\\s+${city},?\\s+([A-Za-z]+(?:\\s+[A-Za-z]+)?)`, 'g')]) {
    for (const hit of t.matchAll(re)) {
      const raw = hit[2];
      const code = raw.length === 2 ? raw : STATE_NAMES[raw.toLowerCase()] ?? STATE_NAMES[raw.toLowerCase().split(/\s+/)[0]];
      if (code && STATE_CODES.has(code)) return { city: hit[1].trim(), state: code };
    }
  }
  return null;
}

const LEVEL_PREFIX = /^(?:(?:entry|junior|mid|senior|lead|principal|staff)(?:[- ]level)?)\s+/i;

export function extractFromText(text, fieldNames) {
  const scope = screenScope({ text });
  if (scope.violation) return { screened_out: true, reasons: scope.reasons, prefill: {}, unfilled: fieldNames };

  const t = String(text ?? '');
  const p = {};
  let m;
  const role = '(?:(?:an|a|the)\\s+)?([A-Za-z][A-Za-z /&-]{2,50}?)(?=\\s+(?:in|to|for|at|who|with|on)\\b|[,.]|$)';
  // "hire/hiring" is the strongest cue ("We need to hire a Senior Analyst"); "need/seeking/looking for" is the fallback.
  if ((m = new RegExp(`\\b(?:hire|hiring)\\s+${role}`, 'i').exec(t)) || (m = new RegExp(`\\b(?:need|seeking|looking for)\\s+${role}`, 'i').exec(t))) {
    const title = m[1].trim().replace(LEVEL_PREFIX, '').replace(/\s+/g, ' ');
    if (title) p.title = title;
  }
  if ((m = /\b(entry[- ]level|junior|mid[- ]level|senior|lead|principal|staff)\b/i.exec(t))) p.level = m[1].replace(/\s+/g, ' ').replace(/^./, (c) => c.toUpperCase());
  if ((m = /\b(remote|hybrid|on-?site)\b/i.exec(t))) p.work_mode = m[1].toLowerCase().replace('-', '');
  const loc = parseLocation(t);
  if (loc) p.location = loc;
  if ((m = /\$?\s?(\d{2,3}(?:,\d{3})|\d{2,3}\s?k)\s*(?:-|to|–|—)\s*\$?\s?(\d{2,3}(?:,\d{3})|\d{2,3}\s?k)/i.exec(t))) { p.budget_min = money(m[1]); p.budget_max = money(m[2]); }
  if ((m = /\b(\d{1,3})\s+(?:hires?|openings?|positions?|headcount)\b/i.exec(t))) p.headcount = Number(m[1]);

  // Start date: prefer the text right after "start", else any complete date (with a year) in the description.
  const afterStart = /\bstart(?:s|ing)?(?:\s*date)?\b[^A-Za-z0-9]*([\s\S]{0,40})/i.exec(t);
  const when = (afterStart && parseDateText(afterStart[1])) || parseDateText(t);
  if (when) p.requested_start_date = when;

  // Skills after "Skills in / include / are / : / -" up to the end of the line; split on comma, semicolon, & and "and".
  if ((m = /\b(?:required\s+)?skills?\s*(?:(?:including|include|in|are)\b|[:\-–—])\s*([^\n]+)/i.exec(t))) {
    const list = m[1].replace(/\.\s*$/, '').split(/\s*(?:,|;|&|\band\b)\s*/i).map((s) => s.trim()).filter(Boolean);
    if (list.length) p.required_skills = [...new Set(list)];
  }
  if ((m = /\b(?:in|for)\s+the\s+([A-Z][A-Za-z &]+?)\s+(?:department|team)\b/.exec(t))) p.department = m[1].trim();

  const unfilled = fieldNames.filter((f) => !(f in p));
  return { screened_out: false, reasons: [], prefill: p, unfilled };
}
