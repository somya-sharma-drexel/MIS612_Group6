#!/usr/bin/env node
// OEWS import utility (Member 2; Prerequisites B, 14A.4). Run once per machine:
//
//   node tools/import-oews.mjs /path/to/all_data_M_2025.xlsx            (or the .zip that contains it)
//
// Reads the official BLS OEWS "All data" workbook with Node built-ins only (no npm packages): ZIP central
// directory + streaming raw-inflate + incremental sheet XML parsing, so a very large sheet never has to fit in one
// string. Keeps cross-industry, all-ownership rows for national, state and metro areas, detailed occupations only.
// Writes the read-only local database app/data/oews.db (gitignored) and prints the KB-BLS-v2 manifest values
// (input SHA-256, release, reference period) for the custodian to record in a new versioned KB file.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ------------------------------------------------------------------ minimal ZIP reader
function zipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Not a ZIP/XLSX file (end of central directory not found).');
  const count = buf.readUInt16LE(eocd + 10); let p = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Corrupt ZIP central directory.');
    const method = buf.readUInt16LE(p + 10); const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28); const xlen = buf.readUInt16LE(p + 30); const clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42); const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    out.push({ name, method, csize, local });
    p += 46 + nlen + xlen + clen;
  }
  const dataOf = (e) => {
    const l = e.local; const nlen = buf.readUInt16LE(l + 26); const xlen = buf.readUInt16LE(l + 28);
    return buf.subarray(l + 30 + nlen + xlen, l + 30 + nlen + xlen + e.csize);
  };
  return { list: out, read: (e) => (e.method === 0 ? dataOf(e) : zlib.inflateRawSync(dataOf(e))), stream: (e) => { const s = zlib.createInflateRaw(); s.end(dataOf(e)); return s; } };
}

const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d)).replace(/&amp;/g, '&');

function sharedStrings(xml) {
  const out = [];
  for (const m of xml.matchAll(/<si>([\s\S]*?)<\/si>/g)) out.push(unxml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
  return out;
}
const colIndex = (ref) => { let n = 0; for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

/** Stream rows of a worksheet as arrays of strings. */
async function* sheetRows(stream, strings) {
  let buf = '';
  for await (const chunk of stream) {
    buf += chunk.toString('utf8');
    let end;
    while ((end = buf.indexOf('</row>')) >= 0) {
      const start = buf.lastIndexOf('<row', end);
      const rowXml = buf.slice(start, end);
      buf = buf.slice(end + 6);
      const row = [];
      for (const c of rowXml.matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const t = /t="(\w+)"/.exec(c[2])?.[1];
        const inner = c[3] ?? '';
        let v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? /<t[^>]*>([\s\S]*?)<\/t>/.exec(inner)?.[1] ?? '';
        if (t === 's') v = strings[Number(v)] ?? ''; else v = unxml(v);
        row[colIndex(c[1])] = v;
      }
      yield row;
    }
  }
}

// ------------------------------------------------------------------ import
const AREA_LEVEL = { 1: 'national', 2: 'state', 4: 'metro' }; // OEWS AREA_TYPE codes
const num = (v) => { const x = Number(String(v ?? '').replace(/,/g, '')); return Number.isFinite(x) && String(v).trim() !== '' ? x : null; };

export async function importOews(inputFile, outFile = path.join(APP_ROOT, 'data', 'oews.db')) {
  const raw = fs.readFileSync(inputFile);
  const sha256 = crypto.createHash('sha256').update(raw).digest('hex');
  let zip = zipEntries(raw);
  const inner = zip.list.find((e) => /\.xlsx$/i.test(e.name));
  if (inner) zip = zipEntries(zip.read(inner)); // the BLS download is a .zip containing the .xlsx
  const ss = zip.list.find((e) => e.name === 'xl/sharedStrings.xml');
  const strings = ss ? sharedStrings(zip.read(ss).toString('utf8')) : [];
  const sheet = zip.list.find((e) => /^xl\/worksheets\/sheet1\.xml$/.test(e.name)) ?? zip.list.find((e) => /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name));
  if (!sheet) throw new Error('No worksheet found in the workbook.');

  let header = null; const areas = new Map(); const wages = []; let seen = 0;
  for await (const row of sheetRows(zip.stream(sheet), strings)) {
    if (!header) { header = row.map((h) => String(h ?? '').trim().toUpperCase()); continue; }
    seen++;
    const g = (k) => row[header.indexOf(k)];
    const level = AREA_LEVEL[Number(g('AREA_TYPE'))];
    if (!level || String(g('I_GROUP')).toLowerCase() !== 'cross-industry' || String(g('O_GROUP')).toLowerCase() !== 'detailed') continue;
    if (g('OWN_CODE') !== undefined && !['1235', '1235.0'].includes(String(g('OWN_CODE')))) continue;
    const code = level === 'state' ? String(g('PRIM_STATE')) : level === 'national' ? 'US' : String(g('AREA'));
    if (!areas.has(code)) areas.set(code, { code, name: String(g('AREA_TITLE')), level });
    wages.push({ area: code, soc: String(g('OCC_CODE')), title: String(g('OCC_TITLE')), employment: num(g('TOT_EMP')), p25: num(g('A_PCT25')), p50: num(g('A_MEDIAN')), p75: num(g('A_PCT75')) });
  }
  if (!header || !header.includes('A_MEDIAN')) throw new Error('This does not look like the OEWS All data workbook (no A_MEDIAN column).');

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  if (fs.existsSync(outFile)) fs.rmSync(outFile);
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(outFile);
  db.exec(`CREATE TABLE areas (code TEXT PRIMARY KEY, name TEXT NOT NULL, level TEXT NOT NULL);
           CREATE TABLE wages (area_code TEXT NOT NULL, soc TEXT NOT NULL, title TEXT NOT NULL, employment REAL, p25 REAL, p50 REAL, p75 REAL, PRIMARY KEY (area_code, soc));
           CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);`);
  db.exec('BEGIN');
  const ia = db.prepare('INSERT INTO areas VALUES (?, ?, ?)');
  for (const a of areas.values()) ia.run(a.code, a.name, a.level);
  const iw = db.prepare('INSERT OR REPLACE INTO wages VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const w of wages) iw.run(w.area, w.soc, w.title, w.employment, w.p25, w.p50, w.p75);
  const im = db.prepare('INSERT INTO meta VALUES (?, ?)');
  im.run('input_sha256', sha256); im.run('input_file', path.basename(inputFile)); im.run('imported_at', new Date().toISOString());
  db.exec('COMMIT');
  db.close();
  return { outFile, sha256, rows_seen: seen, areas: areas.size, wage_rows: wages.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const input = process.argv[2];
  if (!input) { console.error('Usage: node tools/import-oews.mjs <all_data_M_2025.xlsx | oesm25all.zip>'); process.exit(2); }
  importOews(input).then((r) => {
    console.log(`OEWS import complete: ${r.wage_rows} wage rows, ${r.areas} areas (from ${r.rows_seen} rows).`);
    console.log(`Database: ${r.outFile} (local only; never commit it).`);
    console.log(`Input SHA-256 for the KB-BLS-v2 manifest: ${r.sha256}`);
  }).catch((e) => { console.error(`Import failed: ${e.message}`); process.exit(1); });
}
