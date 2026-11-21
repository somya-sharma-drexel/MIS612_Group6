// Member 2 - deterministic arithmetic for C1-C5 (Section 21.6). Agents never estimate these numbers.
export function median(xs) {
  const a = [...xs].sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
/** Percent with sufficient stored precision (4 dp); display rounds to 1 dp (21.6). */
export const pct = (x) => Math.round(x * 10000) / 10000;
export const c1 = (ads) => median(ads.map((a) => (a.min + a.max) / 2));
export const c2 = (C1, p50) => pct((Math.abs(C1 - p50) / p50) * 100);
export const c3 = (live, snap) => pct((Math.abs(live - snap) / snap) * 100);
export const c4 = (bmin, bmax, p50) => pct((((bmin + bmax) / 2) - p50) / p50 * 100);
export const fmtPct = (x) => `${x > 0 ? '+' : ''}${x.toFixed(1)}%`;
export const fmtUsd = (x) => `$${Math.round(x).toLocaleString('en-US')}`;
