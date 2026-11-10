// Persistence tests: append-only history, flag-clear rules, run ids, timestamps, superseded results.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../server/db/store.mjs';

const mk = () => { const s = new Store(':memory:'); const run = s.createRun({ created_by: 'u', request: { a: 1 } }); return { s, run }; };
const sr = (run_id, over = {}) => ({ run_id, step: 1, attempt: 1, revision: 1, status: 'passed', output: { x: 1 }, started_at: new Date().toISOString(), finished_at: new Date().toISOString(), ...over });

test('run ids are sequential R-#### and timestamps are UTC ISO-8601', () => {
  const s = new Store(':memory:');
  const a = s.createRun({ created_by: 'u', request: {} }); const b = s.createRun({ created_by: 'u', request: {} });
  assert.deepEqual([a.run_id, b.run_id], ['R-0001', 'R-0002']);
  assert.match(a.created_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(a.status, 'created'); assert.equal(a.token_total, 0);
});

test('step_results are append-only; reruns create new attempts and move the current pointer', () => {
  const { s, run } = mk();
  s.insertStepResult(sr(run.run_id)); s.setCurrent(run.run_id, 1, 1);
  assert.equal(s.nextAttempt(run.run_id, 1), 2);
  s.insertStepResult(sr(run.run_id, { attempt: 2, output: { x: 2 } })); s.setCurrent(run.run_id, 1, 2);
  assert.equal(s.listStepResults(run.run_id, 1).length, 2, 'history preserved');
  assert.deepEqual(s.getCurrentResult(run.run_id, 1).output, { x: 2 });
  assert.throws(() => s.db.prepare('UPDATE step_results SET status = ? WHERE run_id = ?').run('failed', run.run_id), /APPEND_ONLY/);
  assert.throws(() => s.db.prepare('DELETE FROM step_results WHERE run_id = ?').run(run.run_id), /APPEND_ONLY/);
  assert.throws(() => s.insertStepResult(sr(run.run_id, { attempt: 2 })), /UNIQUE/);
});

test('log, decisions, human_edits, calculations, sources are append-only', () => {
  const { s, run } = mk(); const id = run.run_id;
  s.insertLog({ run_id: id, step: 1, agent: 'a', answer_summary: 'x' });
  s.addDecision(id, { escalation_id: 'E1', decision: 'approve', decided_by: 'u', role: 'run_owner', reason: 'because' });
  s.addHumanEdit(id, { section: 's', words_before: 1, words_after: 2, edited_by: 'u' });
  s.addCalculation(id, { calc_id: 'C1', formula: 'f', inputs_refs: [], result: 1 });
  s.addSource(id, { source_id: 'S1', url: 'u', domain: 'd', retrieved_at: 't', figure_or_quote: 'q', passed_tests: {}, used_by_step: 2 });
  for (const t of ['log_entries', 'decisions', 'human_edits', 'calculations', 'sources']) {
    assert.throws(() => s.db.exec(`UPDATE ${t} SET run_id = run_id`), /APPEND_ONLY/, t);
    assert.throws(() => s.db.exec(`DELETE FROM ${t}`), /APPEND_ONLY/, t);
  }
  assert.throws(() => s.addDecision(id, { escalation_id: 'E1', decision: 'approve', decided_by: 'u', role: 'r', reason: '  ' }), /CHECK/);
  assert.throws(() => s.addDecision(id, { escalation_id: 'E1', decision: 'maybe', decided_by: 'u', role: 'r', reason: 'x' }), /CHECK/);
});

test('sources are registered once per run with stable S IDs', () => {
  const { s, run } = mk();
  assert.equal(s.nextSourceId(run.run_id), 'S1');
  s.addSource(run.run_id, { source_id: 'S1', url: 'u', domain: 'd', retrieved_at: 't', figure_or_quote: 'q', passed_tests: { domain: true }, used_by_step: 2 });
  assert.equal(s.nextSourceId(run.run_id), 'S2');
  assert.throws(() => s.addSource(run.run_id, { source_id: 'S1', url: 'u2', domain: 'd', retrieved_at: 't', figure_or_quote: 'q', passed_tests: {}, used_by_step: 2 }), /UNIQUE|PRIMARY/);
});

test('flags: clearing requires cleared_by + reason, never reopen, never delete, identity immutable', () => {
  const { s, run } = mk(); const id = run.run_id;
  const f = s.raiseFlag(id, { code: 'E1', raised_by_step: 2 });
  assert.equal(f, 'F1');
  assert.throws(() => s.clearFlag(id, f, { cleared_by: 'u', reason: '   ' }), /FLAG_CLEAR_REQUIRES_AUTHORIZED_REASON/);
  assert.throws(() => s.clearFlag(id, f, { cleared_by: null, reason: 'ok' }), /FLAG_CLEAR_REQUIRES_AUTHORIZED_REASON|NOT NULL|constraint/i);
  assert.throws(() => s.db.exec(`DELETE FROM flags`), /APPEND_ONLY/);
  assert.throws(() => s.db.exec(`UPDATE flags SET code = 'E2'`), /FLAG_IDENTITY_IMMUTABLE/);
  s.clearFlag(id, f, { cleared_by: 'comp', reason: 'approved by reviewer' });
  assert.equal(s.listFlags(id)[0].status, 'cleared');
  assert.throws(() => s.db.exec(`UPDATE flags SET status = 'open'`), /FLAG_ALREADY_CLEARED/);
});

test('transactions roll back atomically', () => {
  const { s, run } = mk();
  assert.throws(() => s.tx(() => { s.insertStepResult(sr(run.run_id)); throw new Error('boom'); }), /boom/);
  assert.equal(s.listStepResults(run.run_id).length, 0);
});

test('current calculations: latest row per calc_id wins, history retained', () => {
  const { s, run } = mk();
  s.addCalculation(run.run_id, { calc_id: 'C4', formula: 'f', inputs_refs: ['REQ.budget_min'], result: -20 });
  s.addCalculation(run.run_id, { calc_id: 'C4', formula: 'f', inputs_refs: ['REQ.budget_min'], result: -5 });
  assert.equal(s.listCalculations(run.run_id).length, 2);
  assert.equal(s.currentCalculations(run.run_id)[0].result, -5);
});
