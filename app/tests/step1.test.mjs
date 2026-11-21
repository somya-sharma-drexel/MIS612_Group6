// Step 1 intake: success, return/correction, deterministic checks, fixtures, history.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { makeApp, validRequest } from './helpers.mjs';
import { validateRequest } from '../server/steps/step1/validate.mjs';
import { loadKb } from '../server/kb/loader.mjs';
import { listFixtures } from '../server/kb/fixtures.mjs';
import { APP_ROOT } from '../server/config/index.mjs';
// BASELINE NOTE (Member 2): tests that verify the bare Handoff A foundation (or plug in a fake later step) boot
// only the Member 1 block via makeApp({ blocks: ['M1'] }); Steps 2-5 are covered in tests/m2-steps.test.mjs.

const kb = loadKb(path.join(APP_ROOT, 'kb'));
const kbReq = kb.get('KB-REQ-v1');
const NOW = new Date('2026-11-09T12:00:00Z');
const V = (over) => validateRequest({ ...validRequest(77), requested_start_date: '2027-02-01', ...over }, kbReq, NOW);

test('valid request passes; validated_request is the request unchanged (contract field order)', () => {
  const req = { ...validRequest(77), requested_start_date: '2027-02-01' };
  const r = validateRequest(req, kbReq, NOW);
  assert.equal(r.status, 'passed'); assert.deepEqual(r.missing_fields, []); assert.deepEqual(r.flags, []);
  assert.deepEqual(r.validated_request, req);
  assert.deepEqual(Object.keys(r.validated_request), [...kbReq.content.fields.map((f) => f.name)]);
});

test('each required field missing -> returned with that field named', () => {
  for (const f of kbReq.content.fields) {
    const req = { ...validRequest(77), requested_start_date: '2027-02-01' }; delete req[f.name];
    const r = validateRequest(req, kbReq, NOW);
    assert.equal(r.status, 'returned', f.name); assert.ok(r.missing_fields.includes(f.name), `${f.name} -> ${r.missing_fields}`); assert.equal(r.validated_request, null);
  }
});

test('invalid values are returned, never repaired', () => {
  const cases = {
    budget_max_below_min: [{ budget_min: 90000, budget_max: 80000 }, 'budget_max'],
    bad_work_mode: [{ work_mode: 'Remote' }, 'work_mode'],
    bad_date_shape: [{ requested_start_date: '02/01/2027' }, 'requested_start_date'],
    impossible_date: [{ requested_start_date: '2027-02-30' }, 'requested_start_date'],
    past_date: [{ requested_start_date: '2026-11-01' }, 'requested_start_date'],
    zero_headcount: [{ headcount: 0 }, 'headcount'],
    fractional_headcount: [{ headcount: 1.5 }, 'headcount'],
    string_budget: [{ budget_min: '68000' }, 'budget_min'],
    negative_budget: [{ budget_min: -1 }, 'budget_min'],
    empty_required_skills: [{ required_skills: [] }, 'required_skills'],
    blank_required_skills: [{ required_skills: ['  '] }, 'required_skills'],
    skills_not_list: [{ required_skills: 'SQL' }, 'required_skills'],
    blank_title: [{ title: '   ' }, 'title'],
    location_missing_state: [{ location: { city: 'Charlotte' } }, 'location.state'],
    location_wrong_type: [{ location: 'Charlotte, NC' }, 'location'],
  };
  for (const [name, [over, field]] of Object.entries(cases)) {
    const r = V(over);
    assert.equal(r.status, 'returned', name); assert.ok(r.missing_fields.includes(field), `${name}: ${r.missing_fields}`);
  }
  assert.equal(V({ preferred_skills: [] }).status, 'passed', 'preferred_skills may be empty');
  assert.equal(V({ budget_min: 80000, budget_max: 80000 }).status, 'passed', 'budget_max >= budget_min (equal ok)');
});

test('start-date flag: <28 days raises START_DATE_SOON (computed in code), >=28 does not', () => {
  const at = (days) => new Date(NOW.getTime() + days * 86400000).toISOString().slice(0, 10);
  assert.deepEqual(V({ requested_start_date: at(14) }).flags.map((f) => f.code), ['START_DATE_SOON']);
  assert.deepEqual(V({ requested_start_date: at(27) }).flags.map((f) => f.code), ['START_DATE_SOON']);
  assert.deepEqual(V({ requested_start_date: at(28) }).flags, []);
  assert.deepEqual(V({ requested_start_date: at(0) }).flags.map((f) => f.code), ['START_DATE_SOON']);
  assert.match(V({ requested_start_date: at(14) }).flags[0].message, /14 day/);
});

test('unknown fields are dropped with a flag, not copied downstream', () => {
  const r = V({ favourite_colour: 'blue' });
  assert.equal(r.status, 'passed'); assert.ok(!('favourite_colour' in r.validated_request));
  assert.deepEqual(r.flags.map((f) => f.code), ['UNKNOWN_FIELD_IGNORED']);
});

test('non-object request returns every field missing', () => {
  const r = validateRequest(null, kbReq, NOW);
  assert.equal(r.status, 'returned'); assert.equal(r.missing_fields.length, kbReq.content.fields.length);
});

test('canonical fixtures T1-T5 produce the Step 1 outcome stated in KB-TEST-v1 (direct validation)', () => {
  for (const f of listFixtures(kb, new Date()).filter((x) => !x.guardrail)) {
    const r = validateRequest(f.request, kbReq, new Date());
    assert.equal(r.status, f.expected.step1.status, f.id);
    if (f.expected.step1.flags) assert.deepEqual(r.flags.map((x) => x.code), f.expected.step1.flags, f.id);
    if (f.expected.step1.missing_fields) assert.deepEqual(r.missing_fields.sort(), [...f.expected.step1.missing_fields].sort(), f.id);
  }
});

test('end-to-end: T1 passes, T4 raises START_DATE_SOON in the flag register, T5 is returned and Step 2 never runs', async () => {
  const app = await makeApp({ blocks: ['M1'] });
  try {
    const cookie = await app.login('hiring_manager');
    const fx = Object.fromEntries((await app.api('GET', '/api/fixtures', { cookie })).body.fixtures.map((f) => [f.id, f]));

    const t1 = await app.api('POST', '/api/runs', { cookie, body: { request: fx.T1.request, test_case_id: 'T1' } });
    assert.equal(t1.status, 201); assert.equal(t1.body.run.status, 'running'); assert.equal(t1.body.run.current_step, 2);
    assert.deepEqual(t1.body.steps[0].current.output.validated_request, fx.T1.request);
    assert.deepEqual(t1.body.flags, []);

    const t4 = await app.api('POST', '/api/runs', { cookie, body: { request: fx.T4.request, test_case_id: 'T4' } });
    assert.equal(t4.body.run.status, 'running'); assert.deepEqual(t4.body.flags.map((f) => [f.code, f.status, f.raised_by_step]), [['START_DATE_SOON', 'open', 1]]);

    const t5 = await app.api('POST', '/api/runs', { cookie, body: { request: fx.T5.request, test_case_id: 'T5' } });
    assert.equal(t5.body.run.status, 'returned'); assert.equal(t5.body.run.current_step, 1);
    assert.deepEqual(t5.body.steps[0].current.output.missing_fields.sort(), ['budget_max', 'budget_min', 'location']);
    assert.equal(t5.body.steps[0].current.output.validated_request, null);
    for (const s of t5.body.steps.slice(1)) assert.equal(s.status, 'waiting', `step ${s.step} must not have run`);
    assert.equal(app.store.listStepResults(t5.body.run.run_id).filter((r) => r.step !== 1).length, 0);
    assert.equal(app.providers.mock.calls.filter((c) => c.step !== 1).length, 0);

    const next = await app.api('POST', `/api/runs/${t5.body.run.run_id}/next`, { cookie });
    assert.equal(next.status, 200); assert.equal(next.body.replayed, true, 'returned run replays its state, never starts Step 2');
    const n2 = await app.api('POST', `/api/runs/${t1.body.run.run_id}/next`, { cookie });
    assert.equal(n2.status, 409); assert.equal(n2.body.error.code, 'STEP_NOT_IMPLEMENTED');
  } finally { await app.close(); }
});

test('return/correction: edit returned run -> created -> running; attempts and log history preserved', async () => {
  const app = await makeApp();
  try {
    const cookie = await app.login('hiring_manager');
    const bad = validRequest(77); delete bad.location; delete bad.budget_max;
    const r1 = await app.api('POST', '/api/runs', { cookie, body: { request: bad, test_case_id: 'T5' } });
    const id = r1.body.run.run_id;
    assert.equal(r1.body.run.status, 'returned');

    const still = await app.api('POST', `/api/runs/${id}/request`, { cookie, body: { request: bad } });
    assert.equal(still.body.run.status, 'returned', 'still-incomplete resubmission returns again');
    assert.equal(still.body.steps[0].attempts, 2);

    const fixed = await app.api('POST', `/api/runs/${id}/request`, { cookie, body: { request: validRequest(77) } });
    assert.equal(fixed.status, 200); assert.equal(fixed.body.run.status, 'running'); assert.equal(fixed.body.run.current_step, 2);
    assert.equal(fixed.body.steps[0].attempts, 3);
    const hist = app.store.listStepResults(id, 1).map((x) => [x.attempt, x.status]);
    assert.deepEqual(hist, [[1, 'returned'], [2, 'returned'], [3, 'passed']], 'earlier attempts never overwritten');
    assert.equal(app.store.getCurrentResult(id, 1).attempt, 3);

    const again = await app.api('POST', `/api/runs/${id}/request`, { cookie, body: { request: validRequest(77) } });
    assert.equal(again.status, 409); assert.equal(again.body.error.code, 'ILLEGAL_STATE');
    const logs = app.store.listLogs(id);
    assert.ok(logs.some((l) => /edited after Step 1 return/.test(l.answer_summary)));
    assert.ok(logs.filter((l) => l.agent === 'Intake').length === 3);
  } finally { await app.close(); }
});

test('bad bodies are rejected without creating a run', async () => {
  const app = await makeApp();
  try {
    const cookie = await app.login('viewer');
    for (const body of [{}, { request: 'x' }, { request: [] }, { request: null }]) {
      const r = await app.api('POST', '/api/runs', { cookie, body });
      assert.equal(r.status, 400, JSON.stringify(body)); assert.equal(r.body.error.code, 'BAD_REQUEST');
    }
    assert.equal((await app.api('POST', '/api/runs', { cookie, body: { request: validRequest(), test_case_id: 'X9' } })).body.error.code, 'BAD_TEST_CASE');
    assert.equal((await app.api('POST', '/api/runs', { cookie, raw: '{bad' })).body.error.code, 'BAD_JSON');
    assert.equal(app.store.listAllRuns().length, 0);
  } finally { await app.close(); }
});

test('Step 1 does not invoke or simulate Step 2 (no step-2 handler, mock responder or result exists)', async () => {
  const app = await makeApp({ blocks: ['M1'] });
  try {
    assert.equal(app.orchestrator.hasStep(2), false);
    assert.equal(app.providers.mock.hasResponder(2), false);
    for (const n of [2, 3, 4, 5, 6, 7, 8, 9, 10]) assert.equal(app.orchestrator.hasStep(n), false);
  } finally { await app.close(); }
});
