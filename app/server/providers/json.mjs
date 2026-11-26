// Local JSON recovery (Section 14A.6 "local repair"): strip code fences and prose, then take the first balanced {...} object.
// Anything that still does not parse is returned to the orchestrator as raw text so its billable schema-retry path applies.
// Cut-off replies (stop reason max_tokens) are NOT repaired.
export function extractJson(text) {
  const s = String(text ?? '').trim();
  const tryParse = (t) => { try { const v = JSON.parse(t); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; } };
  const direct = tryParse(s) ?? tryParse(s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, ''));
  if (direct) return direct;
  for (let start = s.indexOf('{'); start !== -1; start = s.indexOf('{', start + 1)) {
    let depth = 0; let inStr = false; let esc = false;
    for (let i = start; i < s.length; i++) {
      const c = s[i];
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) { const v = tryParse(s.slice(start, i + 1)); if (v) return v; break; }
    }
  }
  return null;
}

/** Date-only ISO string from vendor "page age" text such as "April 30, 2025" or "2025-04-30"; null when unreadable. */
export function toIsoDate(text) {
  if (!text) return null;
  const t = Date.parse(String(text));
  return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10);
}
