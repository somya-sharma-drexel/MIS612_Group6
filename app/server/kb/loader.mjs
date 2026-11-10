// Read-only knowledge-base loader (Section 9, 24.5). Artifacts are deep-frozen at load. There is intentionally NO
// write/update/delete function anywhere in this module or in the HTTP routes. A KB change = new versioned file.
import fs from 'node:fs';
import path from 'node:path';
import { deepFreeze, isKbId } from '../../contracts/index.mjs';

const REQUIRED_META = ['id', 'version', 'name', 'custodian', 'purpose', 'effective_date', 'change_note', 'content'];

export function loadKb(dir) {
  const artifacts = new Map();
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
    const art = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const k of REQUIRED_META) if (!(k in art)) throw new Error(`KB ${f}: missing "${k}"`);
    if (!isKbId(art.id) || `${art.id}.json` !== f) throw new Error(`KB ${f}: id "${art.id}" must match file name and KB-<AREA>-v# form`);
    if (artifacts.has(art.id)) throw new Error(`KB duplicate id ${art.id}`);
    artifacts.set(art.id, deepFreeze(art));
  }
  const api = {
    has: (id) => artifacts.has(id),
    get(id) {
      const a = artifacts.get(id);
      if (!a) { const e = new Error(`KB artifact ${id} not found`); e.code = 'KB_NOT_FOUND'; throw e; }
      return a;
    },
    list: () => [...artifacts.values()].map(({ id, version, name, custodian, authority, purpose, effective_date, change_note }) => ({ id, version, name, custodian, authority: authority ?? null, purpose, effective_date, change_note })),
    ids: () => [...artifacts.keys()],
  };
  return Object.freeze(api);
}
