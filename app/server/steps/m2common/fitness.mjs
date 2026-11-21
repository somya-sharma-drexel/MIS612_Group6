// Member 2 - source-fitness checks SF-1..SF-4 (Section 10, 14A.5) driven by KB-SRC-v1 / KB-COMP-v1.
// Pure functions: no persistence. Steps run these BEFORE returning sources so that a failing source is never
// referenced by an output number (pre-commit reference check, 14A.5). The orchestrator's register re-checks shape.

const DAY = 86400000;

/** Registrable-domain match: "www.indeed.com" matches "indeed.com"; "evilindeed.com" does not. */
export function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return null; }
}
export function domainListed(host, domains = []) {
  if (!host) return false;
  return domains.some((d) => host === d || host.endsWith(`.${d}`));
}
export function isOfficialHost(host, suffixes = []) {
  return !!host && suffixes.some((s) => host.endsWith(s));
}

function ageDays(dateStr, now) {
  if (!dateStr) return null;
  const t = Date.parse(`${String(dateStr).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(t)) return NaN;
  return Math.floor((now.getTime() - t) / DAY);
}

/**
 * Evaluate one candidate source. Returns { passed_tests:{domain,date,location_level,logged}, reasons:[] }.
 *  kind: salary | job_ad | compliance | sourcing | cost
 *  cand: { url, page_date, retrieved_at, figure_or_quote, location_match?, level_match?, open_at_retrieval?, has_pay_range?, confirmed_by_listed? }
 */
export function evaluateSource(kind, cand, { kbSrc, kbComp, now }) {
  const pol = kbSrc.content.kinds[kind];
  if (!pol) throw new Error(`Unknown source kind ${kind}`);
  const reasons = [];
  const host = hostOf(cand.url);

  // SF-1 domain: listed domain (or official suffix for compliance) OR confirmed by a second listed source.
  let domain = domainListed(host, pol.domains) || isOfficialHost(host, pol.official_suffixes ?? []);
  if (!domain && cand.confirmed_by_listed === true) domain = true;
  if (!domain) reasons.push(`SF-1 domain not approved for ${kind}: ${host ?? 'invalid url'}`);

  // SF-2 recency.
  let date;
  const age = ageDays(cand.page_date, now);
  if (age === null) {
    if (kind === 'job_ad') {
      const allow = kbComp?.content?.job_ads?.allow_undated_with_open_evidence === true;
      date = allow && cand.has_pay_range === true && cand.open_at_retrieval === true;
      if (!date) reasons.push('SF-2 undated job ad without pay range + open-at-retrieval evidence');
    } else {
      date = pol.undated_passes === true;
      if (!date) reasons.push('SF-2 undated source');
    }
  } else if (Number.isNaN(age) || age < -1) {
    date = false; reasons.push(`SF-2 unreadable or future date: ${cand.page_date}`);
  } else {
    const limit = kind === 'job_ad' ? (kbComp?.content?.job_ads?.max_age_days ?? pol.recency_days) : pol.recency_days;
    date = age <= limit;
    if (!date) reasons.push(`SF-2 too old: ${age} days > ${limit}`);
  }

  // SF-3 location/level fit (agent states, critic/human reviews). Location-neutral kinds pass.
  let location_level;
  if (pol.location_test === false) location_level = true;
  else if (kind === 'job_ad') location_level = cand.location_match === true && cand.level_match === true;
  else location_level = cand.location_match !== false;
  if (!location_level) reasons.push('SF-3 location/level does not match the request');

  // SF-4 evidence record.
  const logged = typeof cand.url === 'string' && !!host && typeof cand.retrieved_at === 'string' && cand.retrieved_at.length > 0
    && typeof cand.figure_or_quote === 'string' && cand.figure_or_quote.trim().length > 0;
  if (!logged) reasons.push('SF-4 missing URL, retrieval date or exact figure/quote');

  return { passed_tests: { domain, date, location_level, logged }, reasons, host };
}

export const allPassed = (t) => t.domain && t.date && t.location_level && t.logged;

/** Build a register-ready source record (Section 21.5) with a pre-assigned S id. */
export function sourceRecord(source_id, cand, evaluation, step) {
  return {
    source_id, url: cand.url, domain: evaluation.host, page_date: cand.page_date ?? null, retrieved_at: cand.retrieved_at,
    figure_or_quote: cand.figure_or_quote, passed_tests: evaluation.passed_tests, used_by_step: step,
  };
}

/** Next free S ids for this run (sources already registered by earlier steps keep their ids). */
export function sourceIdAllocator(registered) {
  let n = registered.reduce((m, s) => Math.max(m, Number(String(s.source_id).slice(1)) || 0), 0);
  return () => `S${++n}`;
}
