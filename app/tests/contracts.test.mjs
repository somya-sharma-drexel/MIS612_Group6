// Contract tests: Core Contract v1.1 (enums, IDs, request, envelope, numeric trace, registries, state machine).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as C from '../contracts/index.mjs';
import { loadKb } from '../server/kb/loader.mjs';
import { Store } from '../server/db/store.mjs';
import { APP_ROOT } from '../server/config/index.mjs';

test('enums are exactly the frozen v1.1 values and are immutable', () => {
  assert.deepEqual([...C.RUN_STATUS], ['created', 'running', 'returned', 'awaiting_human', 'completed', 'killed', 'failed']);
  assert.deepEqual([...C.STEP_STATUS], ['waiting', 'running', 'passed', 'returned', 'revise', 'sent_back', 'escalated', 'awaiting_human', 'failed', 'killed', 'completed']);
  assert.deepEqual([...C.STEP4_VERDICT], ['approve', 'revise']);
  assert.deepEqual([...C.STEP8_VERDICT], ['approve', 'send_back']);
  assert.deepEqual([...C.HUMAN_DECISION], ['approve', 'change', 'reject']);
  assert.deepEqual([...C.WORK_MODE], ['onsite', 'hybrid', 'remote']);
  assert.throws(() => { 'use strict'; C.RUN_STATUS.push('closed'); }, TypeError);
  assert.equal(C.CONTRACT_VERSION, '1.1');
});

test('identifier conventions', () => {
  assert.ok(C.isRunId('R-0001') && C.isRunId('R-12345') && !C.isRunId('R-1') && !C.isRunId('r-0001'));
  assert.equal(C.formatRunId(7), 'R-0007');
  assert.ok(C.isReqRef('REQ.budget_max') && C.isReqRef('REQ.location.city') && !C.isReqRef('req.budget'));
  assert.ok(C.isKbId('KB-COMP-v1') && C.isKbId('KB-AGT-01-v1') && !C.isKbId('KB-comp-v1') && !C.isKbId('KB-COMP-1'));
  assert.ok(C.isSourceId('S3') && !C.isSourceId('S') && !C.isSourceId('s3'));
  assert.ok(C.isCalcId('C1') && C.isCalcId('C8') && !C.isCalcId('C9') && !C.isCalcId('C0'));
  assert.ok(C.isEscalationId('E8') && !C.isEscalationId('E9'));
  assert.ok(C.isKillId('K4') && !C.isKillId('K5'));
});

test('registries: C1-C8, E1-E8, K1-K4, 10 steps with frozen ownership', () => {
  assert.deepEqual(Object.keys(C.CALCULATIONS), ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8']);
  assert.deepEqual(Object.keys(C.ESCALATIONS), ['E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'E7', 'E8']);
  assert.deepEqual(Object.keys(C.KILLS), ['K1', 'K2', 'K3', 'K4']);
  assert.deepEqual(C.ESCALATIONS.E1.decision_roles, ['hiring_manager', 'compensation_reviewer']);
  assert.deepEqual(C.ESCALATIONS.E8.decision_roles, ['run_owner']);
  assert.equal(C.STEPS[1].owner, 'M1'); assert.equal(C.STEPS[10].owner, 'M1');
  for (const s of [2, 3, 4, 5]) assert.equal(C.STEPS[s].owner, 'M2');
  for (const s of [6, 7, 8, 9]) assert.equal(C.STEPS[s].owner, 'M3');
  assert.equal(C.STEPS[9].agent, false);
  const search = Object.entries(C.STEPS).filter(([, v]) => v.web_search).map(([k]) => Number(k));
  assert.deepEqual(search, [2, 4, 5, 6, 7], 'only Steps 2,4,5,6,7 may use web search');
});

test('dependency/rerun data matches Section 21.10', () => {
  assert.deepEqual([...C.RERUN_ON_CHANGE[2].always], [3, 4, 5, 7, 8]);
  assert.deepEqual([...C.RERUN_ON_CHANGE[5].always], [7, 8]);
  assert.deepEqual([...C.RERUN_ON_CHANGE[6].always], [7, 8]);
  assert.deepEqual([...C.RERUN_ON_CHANGE[7].always], [8]);
  assert.deepEqual([...C.RERUN_ON_CHANGE.step9_start_date_change.always], [7, 8]);
});

test('KB-REQ-v1 artifact and contract constant never drift (field names, types, rules)', () => {
  const kb = loadKb(path.join(APP_ROOT, 'kb'));
  const fromKb = kb.get('KB-REQ-v1').content.fields.map(({ description, ...f }) => f);
  assert.deepEqual(fromKb, JSON.parse(JSON.stringify(C.REQUEST_FIELDS)));
  assert.deepEqual([...C.REQUEST_FIELD_NAMES], ['title', 'level', 'department', 'location', 'work_mode', 'required_skills', 'preferred_skills', 'budget_min', 'budget_max', 'requested_start_date', 'headcount', 'reason_for_hire']);
});

test('request/response envelope (Section 21.3)', () => {
  const env = C.buildRequestEnvelope({ run_id: 'R-0001', step: 1, attempt: 1, request: {}, kb_refs: ['KB-REQ-v1'], instruction_version: 'KB-AGT-01-v1' });
  assert.deepEqual(Object.keys(env).sort(), [...C.REQUEST_ENVELOPE_KEYS].sort());
  assert.deepEqual(C.validateRequestEnvelope(env), []);
  assert.ok(C.validateRequestEnvelope({ ...env, step: 11 }).length);
  assert.ok(C.validateRequestEnvelope({ ...env, attempt: 0 }).length);
  assert.ok(C.validateRequestEnvelope({ ...env, run_id: 'x' }).length);
  const resp = { run_id: 'R-0001', step: 1, status: 'ok', output: {}, flags_raised: [], escalations_raised: [], sources: [], questions_for_humans: [], agent_meta: { instruction_version: 'KB-AGT-01-v1' } };
  assert.deepEqual(C.validateResponseEnvelope(resp), []);
  assert.deepEqual(Object.keys(resp).sort(), [...C.RESPONSE_ENVELOPE_KEYS].sort());
  assert.ok(C.validateResponseEnvelope({ ...resp, output: 'x' }).length);
});

test('numeric contract and K1 trace algorithm (Section 8.2 / 12.1)', () => {
  assert.ok(C.isNumericObject({ value: 5, ref: 'C1' }));
  assert.ok(!C.isNumericObject({ value: '5', ref: 'C1' }) && !C.isNumericObject({ value: NaN, ref: 'C1' }));
  const reg = { req: new Set(['budget_max']), kb: new Set(['KB-COST-v1']), sources: new Set(['S1']), calcs: new Set(['C4']), calcInputs: new Map([['C4', ['REQ.budget_max', 'S1']]]) };
  const good = { a: { value: 1, ref: 'REQ.budget_max' }, list: [{ value: 2, ref: 'KB-COST-v1' }, { value: 3, ref: 'S1' }, { value: 4, ref: 'C4' }] };
  assert.deepEqual(C.traceCheck(good, reg), []);
  const bad = C.traceCheck({ x: { value: 9, ref: 'S99' }, y: { value: 1, ref: 'garbage' }, z: { value: 1, ref: 'REQ.nope' } }, reg);
  assert.deepEqual(bad.map((b) => b.reason).sort(), ['REF_MALFORMED', 'REF_NOT_IN_REGISTER', 'REF_NOT_IN_REGISTER']);
  const badCalc = C.traceCheck({ v: { value: 1, ref: 'C4' } }, { ...reg, calcInputs: new Map([['C4', ['S42']]]) });
  assert.equal(badCalc[0].reason, 'CALC_INPUT_UNRESOLVED');
});

test('Step 1 output validator', () => {
  const ok = { status: 'passed', missing_fields: [], flags: [], validated_request: { a: 1 } };
  assert.deepEqual(C.validateStep1Output(ok), []);
  assert.deepEqual(C.validateStep1Output({ status: 'returned', missing_fields: ['location'], flags: [{ code: 'MISSING_FIELD', message: 'm' }], validated_request: null }), []);
  assert.ok(C.validateStep1Output({ ...ok, status: 'maybe' }).length);
  assert.ok(C.validateStep1Output({ ...ok, validated_request: null }).length);
  assert.ok(C.validateStep1Output({ status: 'returned', missing_fields: [], flags: [], validated_request: null }).length);
  assert.ok(C.validateStep1Output({ status: 'passed' }).length);
});

test('persistence tables contain every frozen column (Section 21.9)', () => {
  const store = new Store(':memory:');
  for (const [table, cols] of Object.entries(C.ENTITY_COLUMNS)) {
    const have = store.db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    for (const c of cols) assert.ok(have.includes(c), `${table}.${c} missing`);
  }
  store.close();
});

test('state machine: exactly the Section 6.1 transitions (closed is not in the enum; see CC-002)', () => {
  const allowed = { created: ['running'], running: ['running', 'returned', 'awaiting_human', 'completed', 'killed', 'failed'], returned: ['created'], awaiting_human: ['running'], completed: [], killed: ['running'], failed: ['running'] };
  for (const from of C.RUN_STATUS) for (const to of C.RUN_STATUS) {
    assert.equal(C.canTransition(from, to), allowed[from].includes(to), `${from} -> ${to}`);
  }
  assert.throws(() => C.assertTransition('completed', 'running'), (e) => e.code === 'ILLEGAL_TRANSITION');
  assert.throws(() => C.assertTransition('returned', 'running'), C.TransitionError);
  assert.ok(!C.RUN_STATUS.includes('closed'));
});

test('contract folder has no dependency on server code', () => {
  for (const f of fs.readdirSync(path.join(APP_ROOT, 'contracts'))) {
    const src = fs.readFileSync(path.join(APP_ROOT, 'contracts', f), 'utf8');
    assert.ok(!/from ['"]\.\.\/server/.test(src), `${f} imports server code`);
  }
});
