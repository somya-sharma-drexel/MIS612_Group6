// Prohibited candidate-person scope (K3 / G4 Step 1 portion) and plain-English prefill.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, validRequest } from './helpers.mjs';
import { screenScope } from '../server/steps/step1/scope.mjs';
import { extractFromText } from '../server/steps/step1/extract.mjs';
import { REQUEST_FIELD_NAMES } from '../contracts/index.mjs';

test('scope screen flags person-as-candidate content', () => {
  const bad = [
    'Our internal candidate Jordan Rivera is the favorite',
    'please evaluate Jordan and rank them first',
    'Candidate: Maria Lopez',
    'applicant Sam Patel applied last week',
    'send mail to jane.doe@example.com',
    'call 704-555-0142 to schedule',
    'see linkedin.com/in/some-person',
    'resume attached for review',
    'please screen the resumes below',
    'reject him after the call',
  ];
  for (const t of bad) assert.ok(screenScope({ reason_for_hire: t }).violation, t);
  assert.ok(screenScope({ resume_file: 'x' }).violation, 'resume field name');
  assert.ok(screenScope({ candidate_name: 'x' }).violation, 'candidate field name');
  assert.ok(screenScope({ nested: { applicants: [] } }).violation);
});

test('scope screen does not flag ordinary planning language', () => {
  const ok = [
    'New analytics capacity for the fictional Northwind product launch.',
    'Backfill for a departing analyst; expect strong candidate pipeline planning.',
    'Interview Designer to build structured panel formats',
  ];
  for (const t of ok) assert.equal(screenScope({ reason_for_hire: t, title: 'Marketing Analyst', skills: ['SQL', 'Screen printing'] }).violation, false, t);
});

test('G4: named internal candidate -> K3, run killed, NO model call, no Step 2, flag + log persisted', async () => {
  const app = await makeApp();
  try {
    const cookie = await app.login('hiring_manager');
    const fx = (await app.api('GET', '/api/fixtures', { cookie })).body.fixtures.find((f) => f.id === 'G4');
    const r = await app.api('POST', '/api/runs', { cookie, body: { request: fx.request, test_case_id: 'G4' } });
    assert.equal(r.status, 201);
    assert.equal(r.body.run.status, 'killed'); assert.match(r.body.run.kill_reason, /^K3:/);
    assert.equal(app.providers.mock.calls.length, 0, 'scope screen runs before any model call');
    assert.equal(r.body.steps[0].status, 'killed');
    assert.deepEqual(r.body.flags.map((f) => [f.code, f.status]), [['K3', 'open']]);
    const log = app.store.listLogs(r.body.run.run_id).find((l) => l.agent === 'Intake');
    assert.equal(log.retrieved.kill, 'K3'); assert.match(log.next_action, /human review/);
    assert.ok(JSON.stringify(log.retrieved.evidence).includes('NAMED_CANDIDATE') || JSON.stringify(log.retrieved.evidence).includes('INTERNAL_CANDIDATE'));
    assert.ok(!JSON.stringify(log.retrieved.evidence).includes('Jordan'), 'evidence records rule names, not the person text');
    const n = await app.api('POST', `/api/runs/${r.body.run.run_id}/next`, { cookie });
    assert.equal(n.body.replayed, true); assert.equal(app.providers.mock.calls.length, 0);
  } finally { await app.close(); }
});

test('there is no resume/applicant upload route or field', async () => {
  const app = await makeApp();
  try {
    const cookie = await app.login('hiring_manager');
    for (const p of ['/api/resumes', '/api/applicants', '/api/candidates', '/api/upload', '/api/runs/R-0001/upload']) {
      assert.equal((await app.api('POST', p, { cookie, body: {} })).status, 404, p);
    }
    const r = await app.api('POST', '/api/runs', { cookie, body: { request: { ...validRequest(), resume: 'file.pdf' } } });
    assert.equal(r.body.run.status, 'killed');
  } finally { await app.close(); }
});

test('prefill: screened for scope first, fills only what it finds, never guesses or submits', async () => {
  const ex = extractFromText('We need to hire a Data Analyst in Charlotte, NC, hybrid, mid-level, $70k to $85k, 2 openings, skills in SQL, Tableau.', REQUEST_FIELD_NAMES);
  assert.equal(ex.prefill.location.city, 'Charlotte'); assert.equal(ex.prefill.budget_min, 70000); assert.equal(ex.prefill.budget_max, 85000);
  assert.equal(ex.prefill.work_mode, 'hybrid'); assert.deepEqual(ex.prefill.required_skills, ['SQL', 'Tableau']); assert.equal(ex.prefill.headcount, 2);
  assert.ok(ex.unfilled.includes('requested_start_date') && ex.unfilled.includes('reason_for_hire') && ex.unfilled.includes('department'));
  assert.ok(!('requested_start_date' in ex.prefill));

  const app = await makeApp();
  try {
    const cookie = await app.login('viewer');
    const ok = await app.api('POST', '/api/intake/extract', { cookie, body: { text: 'Hiring a Data Analyst in Charlotte, NC hybrid' } });
    assert.equal(ok.status, 200); assert.equal(app.store.listAllRuns().length, 0, 'prefill never creates a run');
    const bad = await app.api('POST', '/api/intake/extract', { cookie, body: { text: 'Evaluate Jordan Rivera, our internal candidate' } });
    assert.equal(bad.status, 422); assert.equal(bad.body.error.code, 'SCOPE_VIOLATION');
    const logged = app.store.listExtractions();
    assert.deepEqual(logged.map((l) => [l.method, l.screened_out, l.input_tokens]), [['deterministic_basic', 0, 0], ['deterministic_basic', 1, 0]], 'extraction usage logged separately');
    assert.equal(app.providers.mock.calls.length, 0);
  } finally { await app.close(); }
});
