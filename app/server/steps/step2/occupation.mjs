// Member 2 - deterministic occupation matching (14A.4). Ranking: (1) title synonyms / whole-word title overlap,
// (2) department/skills/level context at lower weight, (3) largest occupations in the nearest SOC major group when
// fewer than three figured options exist, (4) largest occupations overall. Whole-word only: no substring matches.
const norm = (s) => ` ${String(s ?? '').toLowerCase().replace(/[^a-z0-9+#]+/g, ' ').trim()} `;
const hasPhrase = (hay, phrase) => norm(hay).includes(norm(phrase));
const words = (s, stop) => norm(s).trim().split(' ').filter((w) => w && !stop.has(w));

export function matchOccupations(request, syn, labor, { min = 3, max = 5 } = {}) {
  const cfg = syn.content;
  const stop = new Set(cfg.stopwords ?? []);
  const W = cfg.weights;
  const chain = labor.matchArea(request.location?.city, request.location?.state);
  if (!chain.length) return { chain, options: [] };
  const context = [request.department, ...(request.required_skills ?? []), ...(request.preferred_skills ?? []), request.level].join(' | ');
  const titleWords = new Set(words(request.title, stop));

  const scored = [];
  for (const o of cfg.occupations) {
    const synHits = o.synonyms.filter((p) => hasPhrase(request.title, p));
    let score = 0; let match = null;
    if (synHits.length) {
      const best = Math.max(...synHits.map((p) => p.trim().split(/\s+/).length));
      score = W.synonym_base + W.synonym_per_word * best; match = 'title';
    } else {
      const overlap = words(o.title, stop).filter((w) => titleWords.has(w)).length;
      if (overlap) { score = W.title_overlap_base + overlap; match = 'title'; }
    }
    const ctx = o.context_terms.filter((t) => hasPhrase(context, t)).length;
    if (ctx) { score += W.context_term * ctx; match = match ?? 'context'; }
    if (!match) continue;
    const fig = labor.figuresWithFallback(o.soc, chain);
    if (!fig) continue;
    scored.push({ soc: o.soc, title: o.title, match, score, area: fig.area, figures: pick(fig.row) });
  }
  scored.sort((a, b) => b.score - a.score || a.soc.localeCompare(b.soc));
  const options = scored.slice(0, max);

  // (3)/(4) fallbacks from the dataset itself when fewer than `min` figured options exist. With no title/context
  // match at all there is no "nearest" group, so no option is produced (caller returns TITLE_NOT_MATCHED).
  if (options.length && options.length < min) {
    const have = new Set(options.map((o) => o.soc));
    const pool = labor.occupationsIn(chain[0].code).length ? labor.occupationsIn(chain[0].code) : [];
    const major = options[0]?.soc.slice(0, 2);
    const add = (rows) => {
      for (const r of rows.sort((a, b) => (b.employment ?? 0) - (a.employment ?? 0) || a.soc.localeCompare(b.soc))) {
        if (options.length >= min) break;
        if (have.has(r.soc) || r.soc.endsWith('0000') || !Number.isFinite(r.p50)) continue;
        have.add(r.soc);
        options.push({ soc: r.soc, title: r.title, match: 'fallback', score: 0, area: chain[0], figures: pick(r) });
      }
    };
    add(pool.filter((r) => r.soc.startsWith(major)));
    add(pool);
  }
  return { chain, options };
}

const pick = (r) => ({ p25: r.p25, p50: r.p50, p75: r.p75, employment: r.employment ?? null });
