// Helpers that drive the REAL application over HTTP through the whole run (Steps 1-9, human decisions, sign-off, Step 10).
import { makeApp, validRequest } from './helpers.mjs';

export { makeApp, validRequest };

export async function sessions(app) {
  const ck = {};
  for (const role of ['hiring_manager', 'run_owner', 'compensation_reviewer', 'compliance_reviewer', 'viewer']) ck[role] = await app.login(role);
  return ck;
}

export const fixtureRequest = async (app, ck, id) => (await app.api('GET', '/api/fixtures', { cookie: ck.viewer })).body.fixtures.find((f) => f.id === id).request;

/** Create a run and advance it step by step until it stops being `running` (checkpoint, killed, returned, failed). */
export async function startRun(app, ck, request, test_case_id = null, as = 'hiring_manager') {
  const r = await app.api('POST', '/api/runs', { cookie: ck[as], body: { request, test_case_id } });
  const id = r.body.run.run_id;
  for (let i = 0; i < 24; i++) {
    const n = await app.api('POST', `/api/runs/${id}/next`, { cookie: ck[as] });
    if (n.status !== 200 || n.body.run.status !== 'running') break;
  }
  return id;
}

export const runDetail = async (app, ck, id, as = 'run_owner') => (await app.api('GET', `/api/runs/${id}`, { cookie: ck[as] })).body;

/** Approve every open governed escalation using each of its assigned roles (the latest decision per role counts). */
export async function approveOpenEscalations(app, ck, id, reason = 'Reviewed and accepted by the assigned role.') {
  for (let guard = 0; guard < 12; guard++) {
    const d = await runDetail(app, ck, id);
    const open = d.flags.filter((f) => f.status === 'open' && /^E[1-8]$/.test(f.code));
    if (!open.length || d.run.status !== 'awaiting_human') return d;
    for (const flag of open) {
      for (const role of flag.decision_roles) {
        const r = await app.api('POST', `/api/runs/${id}/decisions`, { cookie: ck[role], body: { escalation_id: flag.flag_id, decision: 'approve', reason } });
        if (r.status !== 200 && r.status !== 409) throw new Error(`decision ${flag.code} by ${role} failed: ${r.status} ${r.text}`);
      }
    }
  }
  throw new Error('escalations did not converge');
}

export const signOff = (app, ck, id, reason = 'All decisions recorded; approved for assembly.') =>
  app.api('POST', `/api/runs/${id}/signoff`, { cookie: ck.run_owner, body: { reason } });

export const assemble = (app, ck, id, as = 'run_owner') => app.api('POST', `/api/runs/${id}/next`, { cookie: ck[as] });

/** Full happy path: request -> Steps 1-8 -> decisions -> sign-off -> Step 10. Returns { id, detail, pkg }. */
export async function completeRun(app, ck, request, test_case_id = null) {
  const id = await startRun(app, ck, request, test_case_id);
  await approveOpenEscalations(app, ck, id);
  const so = await signOff(app, ck, id);
  if (so.status !== 200) throw new Error(`sign-off failed ${so.status} ${so.text}`);
  const st = await assemble(app, ck, id);
  if (st.status !== 200) throw new Error(`Step 10 failed ${st.status} ${st.text}`);
  const pkg = await app.api('GET', `/api/runs/${id}/package`, { cookie: ck.run_owner });
  return { id, detail: st.body, pkg: pkg.body };
}

/** Parse a PDF produced by server/export: structure checks plus the text it paints. */
export function readPdf(buf) {
  const s = buf.toString('latin1');
  const out = { header: s.slice(0, 8), errors: [] };
  const sx = /startxref\n(\d+)\n%%EOF\n$/.exec(s);
  if (!sx) { out.errors.push('no startxref/%%EOF trailer'); return out; }
  const tail = s.slice(Number(sx[1]));
  if (!tail.startsWith('xref')) out.errors.push('startxref does not point at xref');
  const count = Number(/xref\n0 (\d+)\n/.exec(tail)[1]);
  const offsets = [...tail.matchAll(/(\d{10}) 00000 n \n/g)].map((m) => Number(m[1]));
  if (offsets.length !== count - 1) out.errors.push(`xref lists ${offsets.length} objects, expected ${count - 1}`);
  offsets.forEach((off, i) => { if (!s.slice(off).startsWith(`${i + 1} 0 obj`)) out.errors.push(`object ${i + 1} offset is wrong`); });
  for (const m of s.matchAll(/<< \/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/g)) if (Buffer.byteLength(m[2], 'latin1') !== Number(m[1])) out.errors.push('stream /Length mismatch');
  out.pages = Number(/\/Count (\d+)/.exec(s)[1]);
  out.pageObjects = (s.match(/\/Type \/Page /g) ?? []).length;
  out.text = [...s.matchAll(/\(((?:[^()\\]|\\.)*)\) Tj/g)].map((m) => m[1].replace(/\\([()\\])/g, '$1'));
  out.nonAscii = /[^\x00-\x7f]/.test(s.slice(20));
  return out;
}
