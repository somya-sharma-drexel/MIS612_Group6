// Member 2 - labor-data access for Step 2 (14A.4). Dataset-first: the local read-only OEWS SQLite database
// (app/data/oews.db, built by tools/import-oews.mjs) when present; otherwise the KB-BLS-v1 snapshot, and the
// fallback is stated visibly. Code - never the model - supplies BLS percentile figures.
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

/** Principal cities and states parsed from an OEWS metro name, e.g. "Charlotte-Concord-Gastonia, NC-SC". */
export function parseMetroName(name) {
  const [cityPart = '', statePart = ''] = String(name).split(',');
  return {
    cities: cityPart.split('-').map((c) => c.trim().toLowerCase()).filter(Boolean),
    states: statePart.trim().split('-').map((s) => s.trim().toUpperCase()).filter(Boolean),
  };
}

function makeSource({ kind, kbId, meta, areas, wageRows }) {
  const byArea = new Map();
  for (const w of wageRows) {
    if (!byArea.has(w.area)) byArea.set(w.area, new Map());
    byArea.get(w.area).set(w.soc, w);
  }
  const metros = areas.filter((a) => a.level === 'metro').map((a) => ({ ...a, ...parseMetroName(a.name) }));
  return {
    kind, kbId, meta,
    /** Deterministic area match: metro, then state, then national (14A.4). */
    matchArea(city, state) {
      const c = String(city ?? '').trim().toLowerCase();
      const s = String(state ?? '').trim().toUpperCase();
      const metro = metros.find((m) => m.cities.includes(c) && m.states.includes(s));
      const chain = [];
      if (metro) chain.push(metro);
      const st = areas.find((a) => a.level === 'state' && a.code === s);
      if (st) chain.push(st);
      const nat = areas.find((a) => a.level === 'national');
      if (nat) chain.push(nat);
      return chain.map(({ code, name, level }) => ({ code, name, level }));
    },
    figures(soc, areaCode) { return byArea.get(areaCode)?.get(soc) ?? null; },
    /** First area in the fallback chain that has figures for this SOC. */
    figuresWithFallback(soc, chain) {
      for (const a of chain) { const f = this.figures(soc, a.code); if (f && Number.isFinite(f.p50)) return { area: a, row: f }; }
      return null;
    },
    occupationsIn(areaCode) { return [...(byArea.get(areaCode)?.values() ?? [])]; },
  };
}

export function loadLaborData(kb, { oewsDbFile } = {}) {
  if (oewsDbFile && fs.existsSync(oewsDbFile) && kb.has('KB-BLS-v2')) {
    try {
      const db = new DatabaseSync(oewsDbFile, { readOnly: true });
      const areas = db.prepare('SELECT code, name, level FROM areas').all();
      const wageRows = db.prepare('SELECT area_code AS area, soc, title, employment, p25, p50, p75 FROM wages').all();
      db.close();
      const man = kb.get('KB-BLS-v2').content;
      return makeSource({ kind: 'dataset', kbId: 'KB-BLS-v2', meta: { label: man.release, url: man.url, table_date: man.reference_period, fallback: false }, areas, wageRows });
    } catch { /* fall through to snapshot */ }
  }
  const snap = kb.get('KB-BLS-v1').content;
  return makeSource({
    kind: 'snapshot', kbId: 'KB-BLS-v1',
    meta: { label: snap.release, url: snap.url, table_date: snap.reference_period, fallback: true },
    areas: snap.areas, wageRows: snap.wages,
  });
}
