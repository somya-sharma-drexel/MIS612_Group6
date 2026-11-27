// Live-model slips: Step 6 normalization (sloppy-but-unambiguous shapes only) and the failed-attempt model output excerpt.
// Hermetic: in-memory DB, Mock provider, fictional data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.mjs';
import { listFixtures } from '../server/kb/fixtures.mjs';
import { step6MockResponder } from '../server/steps/step6/mock.mjs';
import { normalizeInterview, validateInterview } from '../server/steps/step6/index.mjs';
import { OUTPUT_RULES } from '../server/providers/prompt.mjs';

const OWNER = { username: 'run_owner', role: 'run_owner' };
const good = () => ({
  stages: [{ name: 'Recruiter screen', duration_min: 30, interviewers: ['Recruiter'] }],
  questions: [{ skill: 'SQL', stage: 'Recruiter screen', text: 'Describe a query you tuned.', format: 'structured' }],
  rubric: [{ skill: 'SQL', anchors: { 1: 'a', 2: 'b', 3: 'c', 4: 'd', 5: 'e' } }],
  removed: [],
});
const norm = (patch) => normalizeInterview({ ...good(), ...patch });

test('the prompt rules carry the generic types/null sentence', () => {
  assert.match(OUTPUT_RULES, /numbers must be JSON numbers.*lists must be JSON arrays.*null, never omitted/);
});

test('normalizeInterview fixes each sloppy shape and records it', () => {
  for (const [v, want] of [['30', 30], ['30 min', 30], ['45 minutes', 45], [' 60 mins ', 60]]) {
    const r = norm({ stages: [{ name: 'S', duration_min: v, interviewers: ['A'] }] });
    assert.equal(r.output.stages[0].duration_min, want, String(v)); assert.equal(r.applied.length, 1);
  }
  assert.deepEqual(norm({ stages: [{ name: 'S', duration_min: 30, interviewers: 'Recruiter, Hiring manager; and HR' }] }).output.stages[0].interviewers, ['Recruiter', 'Hiring manager', 'HR']);
  for (const v of [undefined, '', 'none', 'null', 'N/A']) {
    const r = norm({ removed: [{ text: 't', reason: 'r', source_ref: v }] });
    assert.equal(r.output.removed[0].source_ref, null, String(v));
  }
  const { source_ref, ...noRef } = { text: 't', reason: 'r', source_ref: 1 };
  assert.equal(norm({ removed: [noRef] }).output.removed[0].source_ref, null);
  assert.deepEqual(norm({ removed: undefined }).output.removed, []);
  assert.deepEqual(norm({ removed: null }).output.removed, []);
  const a = norm({ rubric: [{ skill: 'SQL', anchors: ['a', 'b', 'c', 'd', 'e'] }] });
  assert.deepEqual(a.output.rubric[0].anchors, { 1: 'a', 2: 'b', 3: 'c', 4: 'd', 5: 'e' });
});

test('normalizeInterview leaves correct and ambiguous values alone, never mutates, and is idempotent', () => {
  const clean = good(); const r = normalizeInterview(clean);
  assert.deepEqual(r.output, good()); assert.deepEqual(r.applied, []);
  const traced = { value: 30, ref: 'KB-INT-v1' };
  assert.deepEqual(norm({ stages: [{ name: 'S', duration_min: traced, interviewers: ['A'] }] }).output.stages[0].duration_min, traced);
  for (const v of ['about half an hour', '30 hours', '-5', '']) assert.equal(norm({ stages: [{ name: 'S', duration_min: v, interviewers: ['A'] }] }).output.stages[0].duration_min, v);
  assert.equal(norm({ rubric: [{ skill: 'SQL', anchors: ['a', 'b', 'c', 'd'] }] }).output.rubric[0].anchors.length, 4, 'wrong count is not guessed');
  const sloppy = { ...good(), stages: [{ name: 'S', duration_min: '30 min', interviewers: 'A, B' }], removed: undefined };
  const snapshot = JSON.stringify(sloppy);
  const once = normalizeInterview(sloppy); assert.equal(JSON.stringify(sloppy), snapshot, 'input untouched');
  const twice = normalizeInterview(once.output); assert.deepEqual(twice.output, once.output); assert.deepEqual(twice.applied, []);
  assert.deepEqual(normalizeInterview(null), { output: null, applied: [] });
});

test('real checks are not loosened: genuinely wrong output still fails validateInterview with the same messages', () => {
  const bad = (patch, skills, standards) => validateInterview(normalizeInterview({ ...good(), ...patch }).output, skills, standards);
  assert.deepEqual(bad({ stages: [{ name: 'S', duration_min: 'soon', interviewers: ['A'] }] }), ['stages must contain name, positive duration_min, interviewers[]']);
  assert.deepEqual(bad({ stages: [{ name: 'S', duration_min: 0, interviewers: ['A'] }] }), ['stages must contain name, positive duration_min, interviewers[]']);
  assert.deepEqual(bad({ removed: [{ text: 't', reason: 'r', source_ref: 'made-up' }] }), ['removed must contain text,reason,source_ref']);
  assert.deepEqual(bad({ rubric: [{ skill: 'SQL', anchors: { 1: 'a', 2: 'b', 3: 'c', 4: 'd' } }] }), ['rubric requires anchors 1..5']);
  assert.ok(bad({}, ['SQL', 'Excel']).includes('skill not covered by question: Excel'));
  assert.ok(bad({}, ['SQL'], { allowed_formats: ['behavioral'], stages: ['Recruiter screen'] }).includes('unapproved question format: structured'));
  assert.ok(bad({}, ['SQL'], { allowed_formats: ['structured'], stages: ['Other'] }).includes('unapproved interview stage: Recruiter screen'));
});

async function drive(app, id) {
  for (let i = 0; i < 20; i++) { const r = app.store.getRun(id); if (!['created', 'running'].includes(r.status)) break; try { await app.orchestrator.advance(id, OWNER); } catch { break; } }
  return app.store.getRun(id);
}
const start = (app) => app.orchestrator.createRun({ actor: OWNER, request: listFixtures(app.kb).find((x) => x.id === 'T1').request, test_case_id: 'T1' }).run.run_id;

test('end to end: a sloppy live-style Step 6 answer still passes, and the audit log records what was normalized', async () => {
  const a = await makeApp();
  try {
    a.providers.mock.registerResponder(6, (env) => {
      const o = step6MockResponder(env);
      o.output.stages = o.output.stages.map((s, i) => ({ ...s, duration_min: i === 0 ? '30 min' : String(45), interviewers: Array.isArray(s.interviewers) ? s.interviewers.join(', ') : s.interviewers }));
      o.output.rubric = o.output.rubric.map((r) => ({ ...r, anchors: [1, 2, 3, 4, 5].map((k) => r.anchors[k]) }));
      o.output.removed = o.output.removed.map((r) => ({ ...r, source_ref: 'none' }));
      return o;
    });
    const id = start(a); const r = await drive(a, id);
    assert.equal(r.status, 'awaiting_human');
    const out = a.store.getCurrentResult(id, 6).output;
    assert.ok(out.stages.every((s) => typeof s.duration_min.value === 'number' && s.duration_min.ref === 'KB-INT-v1'));
    assert.ok(out.stages.every((s) => Array.isArray(s.interviewers)));
    const entry = a.store.listLogs(id).find((l) => l.step === 6);
    assert.ok(entry.retrieved.normalized.includes('stages[0].duration_min text to number'));
    assert.ok(entry.retrieved.normalized.some((x) => x.startsWith('rubric[0].anchors')));
  } finally { await a.close(); }
});

test('a failed schema attempt keeps a bounded, key-redacted model_output_excerpt', async () => {
  const fake = 'sk-ant-api03-FAKEFAKEFAKEFAKEFAKE0000';
  const a = await makeApp();
  try {
    a.providers.mock.registerResponder(6, (env) => {
      const o = step6MockResponder(env);
      o.output.questions = [{ skill: 'SQL', note: `leaked ${fake} ${'x'.repeat(9000)}` }]; // wrong shape -> SCHEMA_INVALID
      return o;
    });
    const id = start(a); const r = await drive(a, id);
    assert.equal(r.status, 'failed');
    const rows = a.store.listStepResults(id, 6).filter((x) => x.status === 'failed');
    assert.equal(rows.length, 3);
    for (const row of rows) {
      assert.equal(row.output.error_code, 'SCHEMA_INVALID');
      assert.equal(typeof row.output.model_output_excerpt, 'string');
      assert.ok(row.output.model_output_excerpt.length <= 6000);
      assert.ok(!row.output.model_output_excerpt.includes(fake) && !row.output.model_output_excerpt.includes('FAKEFAKE'));
      assert.match(row.output.model_output_excerpt, /leaked/);
    }
  } finally { await a.close(); }
  const b = await makeApp();
  try {
    b.providers.mock.registerResponder(6, (env) => { const o = step6MockResponder(env); o.output.stages = 'nonsense'; return o; });
    const id = start(b); await drive(b, id);
    const row = b.store.listStepResults(id, 6).find((x) => x.status === 'failed');
    assert.ok(row && typeof row.output.model_output_excerpt === 'string' && row.output.model_output_excerpt.includes('nonsense'));
  } finally { await b.close(); }
});

// ---- Step 7 live-model tolerance (kept here with the other live-shape tests) ----
import { normalizePlanner } from '../server/steps/step7/index.mjs';
import { screenScope } from '../server/steps/step1/scope.mjs';

test('step 7: a sentence for recruiter_hours_basis is wrapped into the object shape; objects and junk are left alone', () => {
  const a = normalizePlanner({ recruiter_hours_basis: '  Hours from KB-COST-v2.  ', phases: [] });
  assert.deepEqual(a.output.recruiter_hours_basis, { source: 'KB-COST-v2', notes: 'Hours from KB-COST-v2.' });
  assert.equal(a.applied.length, 1);
  const obj = { recruiter_hours_basis: { source: 'x' } };
  assert.deepEqual(normalizePlanner(obj).output, obj);
  for (const bad of [null, 5, '', '   ', ['a']]) assert.equal(normalizePlanner({ recruiter_hours_basis: bad }).output.recruiter_hours_basis, bad);
  assert.equal(normalizePlanner(null).output, null);
});

test('scope screen: aggregate applicant-count fields are fine; fields about a person still stop for review', () => {
  const ok = { scenarios: [{ expected_applicants_ref: 'KB-COST-v1', expected_applicants: { low: 57, high: 151 }, applicants_low: 57 }] };
  assert.equal(screenScope(ok).violation, false);
  for (const k of ['applicant_name', 'applicants_list', 'candidate_name', 'resume', 'expected_applicants_names', 'linkedin_url']) {
    assert.equal(screenScope({ [k]: 'x' }).violation, true, k);
  }
});
