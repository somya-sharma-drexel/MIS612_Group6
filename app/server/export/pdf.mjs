// Minimal dependency-free PDF writer (zero npm packages, Section 14A.1). Text-only documents: Letter pages, the standard
// Helvetica / Helvetica-Bold fonts, word wrapping from the AFM width table, simple tables, a footer with page numbers.
// Streams are left uncompressed so the output can be verified structurally and by text extraction in tests.
const PAGE = { w: 612, h: 792, margin: 54 };
const LEAD = 1.28;

// Helvetica glyph widths (1/1000 em) for ASCII 32..126.
const W = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];

const MAP = { '‘': "'", '’': "'", '“': '"', '”': '"', '–': '-', '—': '-', '…': '...', '→': '->', '≤': '<=', '≥': '>=', '•': '-', ' ': ' ', '·': '-', '−': '-' };

/** Reduce text to what the standard fonts can print (printable ASCII). Accents are stripped, unknown symbols become '?'. */
export function clean(s) {
  let out = '';
  for (const ch of String(s ?? '').replace(/\r/g, '').normalize('NFKD').replace(/[̀-ͯ]/g, '')) {
    if (ch === '\n') out += '\n';
    else if (MAP[ch]) out += MAP[ch];
    else { const c = ch.charCodeAt(0); out += c >= 32 && c <= 126 ? ch : (c === 9 ? ' ' : '?'); }
  }
  return out;
}

const esc = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
export const textWidth = (s, size, bold = false) => [...s].reduce((n, ch) => n + (W[ch.charCodeAt(0) - 32] ?? 556), 0) / 1000 * size * (bold ? 1.08 : 1);

export function wrap(text, width, size, bold = false) {
  const lines = [];
  for (const para of clean(text).split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      let w = word;
      while (textWidth(w, size, bold) > width) { // break an over-long word
        let i = w.length; while (i > 1 && textWidth(w.slice(0, i), size, bold) > width) i--;
        if (line) { lines.push(line); line = ''; }
        lines.push(w.slice(0, i)); w = w.slice(i);
      }
      const next = line ? `${line} ${w}` : w;
      if (textWidth(next, size, bold) <= width) line = next; else { lines.push(line); line = w; }
    }
    lines.push(line);
  }
  while (lines.length > 1 && lines.at(-1) === '') lines.pop();
  return lines;
}

export function createPdf({ title = 'Document', footer = '' } = {}) {
  const pages = [[]];
  let y = PAGE.h - PAGE.margin;
  const contentW = PAGE.w - 2 * PAGE.margin;
  const bottom = PAGE.margin + 18;
  const op = (s) => pages.at(-1).push(s);
  const newPage = () => { pages.push([]); y = PAGE.h - PAGE.margin; };
  const ensure = (h) => { if (y - h < bottom) newPage(); };
  const text = (s, x, yy, size, bold = false) => op(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(2)} ${yy.toFixed(2)} Td (${esc(s)}) Tj ET`);

  const api = {
    spacer(h = 6) { y -= h; },
    pageBreak() { newPage(); },
    heading(s, level = 1) {
      const size = level === 1 ? 18 : level === 2 ? 13.5 : 11;
      const lines = wrap(s, contentW, size, true);
      ensure(lines.length * size * LEAD + (level === 1 ? 14 : 12) + 24);
      y -= level === 1 ? 4 : 12;
      for (const l of lines) { y -= size * LEAD; text(l, PAGE.margin, y, size, true); }
      if (level === 2) { y -= 4; op(`0.55 G 0.6 w ${PAGE.margin} ${(y).toFixed(2)} m ${PAGE.w - PAGE.margin} ${(y).toFixed(2)} l S`); }
      y -= 4;
    },
    paragraph(s, { size = 10, bold = false, indent = 0, gap = 5 } = {}) {
      for (const l of wrap(s, contentW - indent, size, bold)) { ensure(size * LEAD); y -= size * LEAD; text(l, PAGE.margin + indent, y, size, bold); }
      y -= gap;
    },
    bullet(s, size = 10) {
      const lines = wrap(s, contentW - 14, size);
      lines.forEach((l, i) => { ensure(size * LEAD); y -= size * LEAD; if (i === 0) text('-', PAGE.margin + 2, y, size); text(l, PAGE.margin + 14, y, size); });
      y -= 2;
    },
    kv(label, value, size = 10) {
      const lw = 170;
      const L = wrap(label, lw - 6, size, true), V = wrap(value, contentW - lw, size);
      const n = Math.max(L.length, V.length);
      for (let i = 0; i < n; i++) { ensure(size * LEAD); y -= size * LEAD; if (L[i]) text(L[i], PAGE.margin, y, size, true); if (V[i]) text(V[i], PAGE.margin + lw, y, size); }
      y -= 2;
    },
    notice(s, size = 9.5) {
      const lines = wrap(s, contentW - 14, size);
      const h = lines.length * size * LEAD + 8;
      ensure(h + 4);
      op(`0.99 0.95 0.84 rg ${PAGE.margin} ${(y - h).toFixed(2)} ${contentW} ${h.toFixed(2)} re f 0 g`);
      let yy = y - 4;
      for (const l of lines) { yy -= size * LEAD; text(l, PAGE.margin + 7, yy + 1, size); }
      y -= h + 6;
    },
    /** columns: header strings; rows: arrays of strings; weights: relative column widths. */
    table(columns, rows, weights = columns.map(() => 1), size = 8.5) {
      const total = weights.reduce((a, b) => a + b, 0);
      const cw = weights.map((w) => (w / total) * contentW);
      const pad = 3;
      const drawRow = (cells, bold, shade) => {
        const wrapped = cells.map((c, i) => wrap(String(c ?? ''), cw[i] - 2 * pad, size, bold));
        const lines = Math.max(...wrapped.map((w) => w.length));
        const h = lines * size * LEAD + 2 * pad;
        if (y - h < bottom) { newPage(); if (!bold) { drawRow(columns, true, true); } }
        const top = y; const rowBottom = top - h;
        if (shade) op(`0.93 0.94 0.97 rg ${PAGE.margin} ${rowBottom.toFixed(2)} ${contentW} ${h.toFixed(2)} re f 0 g`);
        let x = PAGE.margin;
        wrapped.forEach((ws, i) => { ws.forEach((l, k) => text(l, x + pad, top - pad - (k + 1) * size * LEAD + 2, size, bold)); x += cw[i]; });
        op(`0.8 G 0.5 w ${PAGE.margin} ${rowBottom.toFixed(2)} m ${PAGE.w - PAGE.margin} ${rowBottom.toFixed(2)} l S 0 G`);
        y = rowBottom;
      };
      drawRow(columns, true, true);
      for (const r of rows) drawRow(r, false, false);
      y -= 6;
    },
    build() {
      const n = pages.length;
      const objs = []; // index = object number - 1
      const kids = pages.map((_, i) => `${6 + 2 * i} 0 R`).join(' ');
      objs.push('<< /Type /Catalog /Pages 2 0 R >>');
      objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${n} >>`);
      objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
      objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
      const d = new Date();
      const pad2 = (v) => String(v).padStart(2, '0');
      const stamp = `D:${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`;
      objs.push(`<< /Title (${esc(clean(title))}) /Producer (Hiring Plan Generator) /CreationDate (${stamp}) >>`);
      pages.forEach((ops, i) => {
        const foot = `BT /F1 8 Tf ${PAGE.margin} ${PAGE.margin - 10} Td (${esc(clean(footer))}) Tj ET BT /F1 8 Tf ${PAGE.w - PAGE.margin - 60} ${PAGE.margin - 10} Td (${esc(`Page ${i + 1} of ${n}`)}) Tj ET`;
        const stream = [...ops, foot].join('\n');
        objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.w} ${PAGE.h}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + 2 * i} 0 R >>`);
        objs.push(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
      });
      let body = '%PDF-1.4\n%âãÏÓ\n';
      const offsets = [];
      objs.forEach((o, i) => { offsets.push(Buffer.byteLength(body, 'latin1')); body += `${i + 1} 0 obj\n${o}\nendobj\n`; });
      const xref = Buffer.byteLength(body, 'latin1');
      body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
      body += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
      return Buffer.from(body, 'latin1');
    },
  };
  return api;
}
