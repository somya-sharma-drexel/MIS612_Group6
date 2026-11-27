// Team feedback (DEC-71): awaiting-decision home list, Past Runs scope, draft wording not displayed, uniform buttons.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { makeApp, sessions, fixtureRequest, startRun, runDetail, signOff, assemble, readPdf } from './final-flow.mjs';
import { buildPrompt } from '../server/providers/prompt.mjs';

const here = (f) => fileURLToPath(new URL(f, import.meta.url));
const awaiting = async (app, ck, role) => (await app.api('GET', '/api/runs/awaiting-me', { cookie: ck[role] })).body.runs;
const needsText = (runs, id) => (runs.find((r) => r.run_id === id)?.needs ?? []).map((n) => n.text);
const decide = (app, ck, id, role, flag_id, decision = 'approve') =>
  app.api('POST', `/api/runs/${id}/decisions`, { cookie: ck[role], body: { escalation_id: flag_id, decision, reason: 'Reviewed.' } });

test('home list: each persona sees only what they owe; decided roles drop off; the Run Owner then gets the sign-off; everyone is clear at the end', async () => {
  const app = await makeApp(); const ck = await sessions(app);
  try {
    const id = await startRun(app, ck, await fixtureRequest(app, ck, 'T2'), 'T2'); // E1 (hiring manager + compensation reviewer) and E5 (compliance reviewer)
    const d0 = await runDetail(app, ck, id); assert.equal(d0.run.status, 'awaiting_human');
    const open = Object.fromEntries(d0.flags.filter((f) => f.status === 'open' && /^E[1-8]$/.test(f.code)).map((f) => [f.code, f.flag_id]));
    assert.ok(open.E1 && open.E5, 'T2 raises E1 and E5');

    assert.ok(needsText(await awaiting(app, ck, 'hiring_manager'), id).includes('E1 needs your decision'));
    assert.ok(needsText(await awaiting(app, ck, 'compensation_reviewer'), id).includes('E1 needs your decision'));
    assert.ok(needsText(await awaiting(app, ck, 'compliance_reviewer'), id).includes('E5 needs your decision'));
    assert.ok(!needsText(await awaiting(app, ck, 'compliance_reviewer'), id).some((t) => t.startsWith('E1')), 'a role is not asked about an escalation it does not decide');
    assert.deepEqual(await awaiting(app, ck, 'run_owner'), [], 'no sign-off yet: escalations are open');
    assert.deepEqual(await awaiting(app, ck, 'viewer'), [], 'a viewer never has anything to decide');

    await decide(app, ck, id, 'hiring_manager', open.E1);
    assert.ok(!needsText(await awaiting(app, ck, 'hiring_manager'), id).some((t) => t.startsWith('E1')), 'the hiring manager decided: dropped off their list');
    assert.ok(needsText(await awaiting(app, ck, 'compensation_reviewer'), id).includes('E1 needs your decision'), 'the other role still owes its decision');

    await decide(app, ck, id, 'compensation_reviewer', open.E1);
    await decide(app, ck, id, 'compliance_reviewer', open.E5);
    for (const role of ['hiring_manager', 'compensation_reviewer', 'compliance_reviewer']) assert.deepEqual(needsText(await awaiting(app, ck, role), id), [], `${role} is all set`);
    assert.deepEqual(needsText(await awaiting(app, ck, 'run_owner'), id), ['Ready for your sign-off']);

    assert.equal((await signOff(app, ck, id)).status, 200);
    assert.equal((await assemble(app, ck, id)).status, 200);
    for (const role of ['hiring_manager', 'compensation_reviewer', 'compliance_reviewer', 'run_owner']) assert.deepEqual(await awaiting(app, ck, role), [], `${role}: nothing left after completion`);
  } finally { await app.close(); }
});

test('home list: a rejected plan is closed (nobody owes anything); failed and stopped runs go to the people who can act on them', async () => {
  const app = await makeApp(); const ck = await sessions(app);
  try {
    const id = await startRun(app, ck, await fixtureRequest(app, ck, 'T2'), 'T2');
    const e1 = (await runDetail(app, ck, id)).flags.find((f) => f.code === 'E1').flag_id;
    assert.equal((await decide(app, ck, id, 'hiring_manager', e1, 'reject')).status, 200);
    for (const role of ['hiring_manager', 'compensation_reviewer', 'compliance_reviewer', 'run_owner']) assert.deepEqual(needsText(await awaiting(app, ck, role), id), [], `${role}: rejected plan is closed`);

    // failed -> retry belongs to the submitter or the Run Owner, not to a reviewer
    app.store.updateRun(id, { status: 'failed', current_step: 3 });
    assert.match(needsText(await awaiting(app, ck, 'hiring_manager'), id)[0], /Step 3 .* failed - retry/);
    assert.match(needsText(await awaiting(app, ck, 'run_owner'), id)[0], /failed - retry/);
    assert.deepEqual(needsText(await awaiting(app, ck, 'compensation_reviewer'), id), []);

    // killed: K1 restart and K4 continue are the Run Owner's; K2 is terminal (nobody can act)
    app.store.updateRun(id, { status: 'killed', kill_reason: 'K1: provider outage' });
    assert.match(needsText(await awaiting(app, ck, 'run_owner'), id)[0], /restart needed/);
    assert.deepEqual(needsText(await awaiting(app, ck, 'hiring_manager'), id), [], 'the submitter cannot restart a stopped run');
    app.store.updateRun(id, { kill_reason: 'K4: token cap reached' });
    assert.match(needsText(await awaiting(app, ck, 'run_owner'), id)[0], /token cap/);
    app.store.updateRun(id, { kill_reason: 'K2: integrity failure' });
    assert.deepEqual(needsText(await awaiting(app, ck, 'run_owner'), id), []);
  } finally { await app.close(); }
});

test('Past Runs scope: completed, failed, stopped and returned runs only; waiting and running runs are left out; the default list is unchanged', async () => {
  const app = await makeApp(); const ck = await sessions(app);
  try {
    const req = await fixtureRequest(app, ck, 'T1');
    const ids = {};
    for (const s of ['running', 'awaiting_human', 'completed', 'failed', 'killed', 'returned']) {
      const r = await app.api('POST', '/api/runs', { cookie: ck.hiring_manager, body: { request: req, test_case_id: 'T1' } });
      ids[s] = r.body.run.run_id;
      app.store.updateRun(ids[s], { status: s, ...(s === 'killed' ? { kill_reason: 'K2: x' } : {}) });
    }
    const past = (await app.api('GET', '/api/runs?scope=past', { cookie: ck.hiring_manager })).body.runs.map((r) => r.status).sort();
    assert.deepEqual(past, ['completed', 'failed', 'killed', 'returned']);
    const all = (await app.api('GET', '/api/runs', { cookie: ck.hiring_manager })).body.runs.map((r) => r.status);
    assert.equal(all.length, 6, 'without ?scope=past every visible run is still listed');
  } finally { await app.close(); }
});

test('draft/approval wording is not displayed: package page, PDF, sections, summary and the checkpoint banner', async () => {
  const app = await makeApp(); const ck = await sessions(app);
  try {
    const id = await startRun(app, ck, await fixtureRequest(app, ck, 'T2'), 'T2');
    const d = await runDetail(app, ck, id);
    for (const f of d.flags.filter((x) => x.status === 'open' && /^E[1-8]$/.test(x.code))) for (const role of f.decision_roles) await decide(app, ck, id, role, f.flag_id);
    assert.equal((await signOff(app, ck, id)).status, 200); assert.equal((await assemble(app, ck, id)).status, 200);
    const pkg = (await app.api('GET', `/api/runs/${id}/package`, { cookie: ck.run_owner })).body.package;
    const shown = JSON.stringify([pkg.final_plan.sections, pkg.final_plan.cards, pkg.final_plan.advisory, pkg.one_page_summary]);
    assert.doesNotMatch(shown, /draft|proposed|team approval|classroom/i);
    const res = await fetch(`${app.base}/api/runs/${id}/package.pdf`, { headers: { Cookie: ck.run_owner } });
    const pdf = readPdf(Buffer.from(await res.arrayBuffer()));
    assert.doesNotMatch(pdf.text.join(' '), /draft|proposed|team approval|classroom/i, 'the PDF carries no draft-policy notice');
  } finally { await app.close(); }

  const ui = fs.readFileSync(here('../public/app.js'), 'utf8');
  assert.doesNotMatch(ui, /CLASSROOM MOCK|Draft policy files in use|DRAFT POLICY/);
});

test('every model is told never to mention the draft or approval status of policy files', () => {
  const kb = { has: () => true, get: () => ({ content: { instruction: 'Do the step.' } }) };
  const { system } = buildPrompt({ instruction_version: 'KB-AGT-06-v1', step: 6, attempt: 1, revision: 1, request: {}, inputs: {}, kb_refs: [], open_flags: [], open_escalations: [] }, kb);
  assert.match(system, /Never mention the draft, proposed or approval status/);
});

test('UI: the home page is the awaiting-decision list, decisions are colour-coded with words, and page buttons share one style', () => {
  const ui = fs.readFileSync(here('../public/app.js'), 'utf8');
  assert.match(ui, /Runs Awaiting Decision/); assert.match(ui, /Nothing requires your approval\. You are all set\./);
  assert.doesNotMatch(ui, /class: 'card btn-card'/, 'the three home tiles are gone');
  assert.match(ui, /\/api\/runs\?scope=past/);
  assert.match(ui, /decisionChips\(flag, decisions\)/);
  const css = fs.readFileSync(here('../public/styles.css'), 'utf8');
  for (const c of ['.dec-approve', '.dec-change', '.dec-reject', '.dec-pending']) assert.ok(css.includes(c), c);
  const rule = (sel) => new RegExp(`${sel.replace(/[.[\]]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
  assert.match(rule('button.secondary, .btn.secondary'), /background:\s*var\(--brand\)/, 'secondary buttons no longer look different from primary ones');
});

// ---- follow-up: step label after decisions, button text, home card ----
import { makeApp as makeApp2, sessions as sessions2, fixtureRequest as fixtureRequest2, startRun as startRun2, approveOpenEscalations as approve2, runDetail as runDetail2 } from './final-flow.mjs';

test('a step that raised an escalation is shown as escalated until it is decided, then as passed (stored status is untouched)', async () => {
  const app = await makeApp2(); const ck = await sessions2(app);
  try {
    const id = await startRun2(app, ck, await fixtureRequest2(app, ck, 'T1'), 'T1');
    const before = await runDetail2(app, ck, id);
    assert.equal(before.steps[3].status, 'escalated'); assert.equal(before.steps[3].display_status, 'escalated');
    await approve2(app, ck, id);
    const after = await runDetail2(app, ck, id);
    assert.equal(after.steps[3].status, 'escalated', 'append-only stored status is never rewritten');
    assert.equal(after.steps[3].display_status, 'passed');
    assert.equal(after.steps[0].display_status, 'passed');
  } finally { await app.close(); }
});

test('UI text: the request form button says Submit request and the home page keeps its What this does card', () => {
  const ui = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(ui, /'Resubmit request' : 'Submit request'/); assert.doesNotMatch(ui, /Run Step 1/);
  assert.match(ui, /'What this does'/); assert.match(ui, /Runs Awaiting Decision/);
  assert.match(ui, /badge\(s\.display_status \?\? s\.status\)/);
});
