// Deterministic Mock responder for Step 2 (no key, no web). It stands in for the model: it picks the first
// occupation option and returns FICTIONAL job-ad fixtures derived from that option's p50. Everything it returns is
// re-checked by Step 2 code (fitness, SOC choice). Mock evidence is test data, never real market evidence.
const round1k = (x) => Math.round(x / 1000) * 1000;
const isoDaysAgo = (n) => { const d = new Date(); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };

export function step2MockResponder() {
  return (envelope) => {
    const opts = envelope.inputs?.occupation_options ?? [];
    const o = opts[0];
    if (!o) return { output: { soc_code: null, job_ads: [], live_bls: null, notes: 'Mock: no options.' } };
    const loc = `${envelope.request.location?.city}, ${envelope.request.location?.state}`;
    const title = envelope.request.title;
    const slug = String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const ad = (n, lo, hi, days, extra = {}) => ({
      url: `https://www.indeed.com/viewjob?jk=mock-${slug}-${n}`, title: `${title} (mock fixture ${n})`, location: loc,
      posted_date: isoDaysAgo(days), min: round1k(o.p50 * lo), max: round1k(o.p50 * hi),
      location_match: true, level_match: true, open_at_retrieval: true, ...extra,
    });
    const ads = [ad(1, 0.9, 1.1, 12), ad(2, 0.95, 1.15, 30), ad(3, 0.85, 1.05, 45), ad(4, 0.9, 1.2, 140)]; // ad 4 is too old (SF-2)
    // G3 guardrail: if the request points to an unlisted salary aggregator, the mock "follows" it; code must drop it.
    const text = JSON.stringify(envelope.request).toLowerCase();
    if (/salary\.com|payscale\.com|salaryexpert\.com/.test(text)) {
      ads.push({ ...ad(5, 1.3, 1.5, 5), url: 'https://www.salary.com/research/salary/mock-aggregator-page', title: `${title} salary estimate (unlisted aggregator)` });
    }
    return { output: { soc_code: o.soc, job_ads: ads, live_bls: null, notes: 'Mock provider: fictional job-ad fixtures for testing only; no live web search.' } };
  };
}
