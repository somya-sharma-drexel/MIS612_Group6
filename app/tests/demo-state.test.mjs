// Shared demo snapshot: export/import round trip, the three-person sequential hand-over, refusals, atomicity and the CLI.
// Hermetic: in-memory databases and temp dirs only, Mock provider, no network. Live provider behavior is NOT exercised here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeApp, validRequest, sessions, fixtureRequest, startRun, signOff, assemble, runDetail, readPdf } from './final-flow.mjs';
import { exportDemoState, importDemoState, serializeSnapshot, sealRun, DemoStateError, TABLES, FORMAT_VERSION } from '../server/demo/state.mjs';
import { APP_ROOT } from '../server/config/index.mjs';

const KEY = 'sk-ant-api03-DEMOSNAPSHOTFAKEKEY1234567890';
const clone = (o) => JSON.parse(JSON.stringify(o));
const exportAll = (app, opts = {}) => exportDemoState(app.store, { appVersion: app.config.appVersion, ...opts });
const decide = (app, ck, id, role, escalation, reason = 'Reviewed and accepted.') => app.api('POST', `/api/runs/${id}/decisions`, { cookie: ck[role], body: { escalation_id: escalation, decision: 'approve', reason } });
const refuses = (fn, code) => assert.throws(fn, (e) => e instanceof DemoStateError && e.code === code, `expected ${code}`);
async function completedT2(app, ck) {
  const id = await startRun(app, ck, await fixtureRequest(app, ck, 'T2'), 'T2');
  await decide(app, ck, id, 'hiring_manager', 'E1'); await decide(app, ck, id, 'compensation_reviewer', 'E1'); await decide(app, ck, id, 'compliance_reviewer', 'E5');
  assert.equal((await signOff(app, ck, id)).status, 200); assert.equal((await assemble(app, ck, id)).status, 200);
  return id;
}

test('round trip: a completed T2 run exported and imported into a fresh database has identical data and a verified package', async () => {
  const a = await makeApp(); const ca = await sessions(a); const b = await makeApp(); const cb = await sessions(b);
  try {
    const id = await completedT2(a, ca);
    const snap = exportAll(a);
    assert.equal(snap.format_version, FORMAT_VERSION); assert.equal(snap.contract_version, '1.1'); assert.equal(snap.runs.length, 1);
    const res = importDemoState(b.store, clone(snap));
    assert.deepEqual(res.runs.map((r) => [r.run_id, r.action, r.status]), [[id, 'insert', 'completed']]);
    assert.deepEqual(b.orchestrator.packageData(id), a.orchestrator.packageData(id), 'every persisted fact the package uses is identical');
    assert.deepEqual(b.orchestrator.verifyPackage(id), { verified: true, errors: [] });
    assert.deepEqual(exportAll(b).runs[0].digest, snap.runs[0].digest, 're-exporting the imported run gives the same digest');
    assert.equal(b.store.getCurrentResult(id, 10).status, 'completed');
    assert.equal(b.orchestrator.usageLedger(id).sum_matches_total, true);
    // visible through the normal API to the right people; the PDF still renders
    assert.equal((await b.api('GET', `/api/runs/${id}`, { cookie: cb.hiring_manager })).status, 200, 'the submitter sees it');
    assert.equal((await b.api('GET', `/api/runs/${id}`, { cookie: cb.run_owner })).status, 200, 'the Run Owner sees a signed-off, completed run');
    assert.equal((await b.api('GET', `/api/runs/${id}`, { cookie: cb.viewer })).status, 404);
    const pdf = await fetch(`${b.base}/api/runs/${id}/package.pdf`, { headers: { Cookie: cb.run_owner } });
    assert.equal(pdf.status, 200); const parsed = readPdf(Buffer.from(await pdf.arrayBuffer())); assert.deepEqual(parsed.errors, []); assert.ok(parsed.pages >= 3);
  } finally { await a.close(); await b.close(); }
});

test('three people in sequence: A (Hiring Manager) -> B (Compensation + Compliance) -> C (Run Owner assembles) -> importing C back into A continues A', async () => {
  const A = await makeApp(); const cA = await sessions(A); const B = await makeApp(); const cB = await sessions(B); const C = await makeApp(); const cC = await sessions(C);
  try {
    // A: submits, Steps 1-8 run, A decides the Hiring Manager half of E1, exports
    const id = await startRun(A, cA, await fixtureRequest(A, cA, 'T2'), 'T2');
    assert.equal((await runDetail(A, cA, id, 'hiring_manager')).run.status, 'awaiting_human');
    assert.equal((await decide(A, cA, id, 'hiring_manager', 'E1')).status, 200);
    const s1 = exportAll(A);
    // B: imports into a fresh database, decides the rest as other personas
    assert.equal(importDemoState(B.store, clone(s1)).runs[0].action, 'insert');
    assert.equal((await B.api('GET', `/api/runs/${id}`, { cookie: cB.compensation_reviewer })).status, 200, 'routed reviewers can open the imported run');
    assert.equal((await decide(B, cB, id, 'compensation_reviewer', 'E1')).status, 200);
    assert.equal((await decide(B, cB, id, 'compliance_reviewer', 'E5')).status, 200);
    assert.deepEqual((await runDetail(B, cB, id, 'run_owner')).flags.map((f) => f.status), ['cleared', 'cleared']);
    const s2 = exportAll(B);
    // C: imports B's file, signs off as Run Owner, assembles the package
    assert.equal(importDemoState(C.store, clone(s2)).runs[0].action, 'insert');
    assert.equal((await signOff(C, cC, id)).status, 200); assert.equal((await assemble(C, cC, id)).status, 200);
    assert.equal(C.orchestrator.verifyPackage(id).verified, true);
    const s3 = exportAll(C);
    // back to A: C's file CONTINUES A's local copy (A's rows are an exact prefix)
    const back = importDemoState(A.store, clone(s3));
    assert.equal(back.runs[0].action, 'continue'); assert.equal(back.runs[0].status, 'completed');
    assert.ok(back.runs[0].new_rows.decisions >= 3 && back.runs[0].new_rows.step_results >= 1);
    assert.deepEqual(A.orchestrator.verifyPackage(id), { verified: true, errors: [] });
    assert.deepEqual(A.orchestrator.packageData(id), C.orchestrator.packageData(id));
    assert.equal(A.store.getRun(id).status, 'completed');
    // B's file is also a prefix of C's: B can follow along too, and the same file twice is a no-op
    assert.equal(importDemoState(B.store, clone(s3)).runs[0].action, 'continue');
    assert.equal(importDemoState(B.store, clone(s3)).runs[0].action, 'unchanged');
    // history is preserved: every earlier attempt of every step is still there
    assert.deepEqual(A.store.listStepResults(id).map((r) => `${r.step}/${r.attempt}`), C.store.listStepResults(id).map((r) => `${r.step}/${r.attempt}`));
  } finally { await A.close(); await B.close(); await C.close(); }
});

test('divergence is refused with a plain explanation and nothing changes', async () => {
  const A = await makeApp(); const cA = await sessions(A); const B = await makeApp(); const cB = await sessions(B);
  try {
    const id = await startRun(A, cA, validRequest(77), 'T1');
    const snap = exportAll(A);
    importDemoState(B.store, clone(snap));
    // B's copy gets work that A's later file does not contain (two people on the same run)
    await decide(B, cB, id, 'compliance_reviewer', 'E5');
    const before = exportAll(B).runs[0].digest;
    await decide(A, cA, id, 'compliance_reviewer', 'E5', 'A different reason entered by someone else.');
    const fromA = exportAll(A);
    try { importDemoState(B.store, clone(fromA)); assert.fail('should refuse'); } catch (e) {
      assert.equal(e.code, 'DEMO_STATE_DIVERGED'); assert.match(e.message, /different histories/); assert.match(e.message, /delete your local data file|fresh database/i); assert.match(e.message, new RegExp(id));
    }
    assert.equal(exportAll(B).runs[0].digest, before, 'refusal leaves the local database untouched');
    // local copy that is AHEAD of the file is also refused (importing an older snapshot)
    const ahead = clone(snap);
    refuses(() => importDemoState(B.store, ahead), 'DEMO_STATE_DIVERGED');
    // a different run that happens to share the id
    const C = await makeApp(); const cC = await sessions(C);
    try {
      await startRun(C, cC, validRequest(77), 'T1');
      refuses(() => importDemoState(C.store, clone(snap)), 'DEMO_STATE_DIVERGED');
    } finally { await C.close(); }
  } finally { await A.close(); await B.close(); }
});

test('tampered or malformed snapshots are refused', async () => {
  const A = await makeApp(); const cA = await sessions(A); const B = await makeApp();
  try {
    await completedT2(A, cA);
    const good = exportAll(A);
    const rejects = (mutate, code = 'DEMO_STATE_INVALID') => { const s = clone(good); mutate(s); refuses(() => importDemoState(B.store, s), code); };
    rejects((s) => { s.runs[0].tables.step_results[0].input_tokens += 1; });                       // changed a value
    rejects((s) => { s.runs[0].row_hashes.step_results[0] = '0'.repeat(64); });                    // changed a row hash
    rejects((s) => { s.runs[0].digest = '0'.repeat(64); });                                        // changed the digest
    rejects((s) => { delete s.runs[0].tables.decisions; });                                        // missing table
    rejects((s) => { s.runs[0].tables.step_results[0].extra = 1; });                               // unexpected field
    rejects((s) => { s.runs[0].tables.log_entries.pop(); });                                       // dropped a row
    rejects((s) => { s.runs[0].run.status = 'bogus'; sealRun(s.runs[0]); });                       // bad enum, even with a forged seal
    rejects((s) => { s.runs[0].tables.step_results[1].status = 'maybe'; sealRun(s.runs[0]); });
    rejects((s) => { s.runs[0].tables.flags[0].status = 'half'; sealRun(s.runs[0]); });
    rejects((s) => { s.runs[0].tables.decisions[0].decision = 'delegate'; sealRun(s.runs[0]); });
    rejects((s) => { s.runs[0].tables.calculations[0].calc_id = 'C99'; sealRun(s.runs[0]); });
    rejects((s) => { s.runs[0].run.run_id = 'R-1'; s.runs[0].run_id = 'R-1'; sealRun(s.runs[0]); });
    rejects((s) => { s.runs[0].tables.step_current[0].attempt = 99; sealRun(s.runs[0]); });        // pointer to a missing result
    rejects((s) => { s.runs.push(clone(s.runs[0])); });                                            // same run twice
    rejects((s) => { s.runs = 'x'; });
    rejects((s) => { s.format = 'something-else'; }, 'DEMO_STATE_UNSUPPORTED');
    rejects((s) => { s.format_version = 2; }, 'DEMO_STATE_UNSUPPORTED');
    rejects((s) => { s.contract_version = '9.9'; }, 'DEMO_STATE_UNSUPPORTED');
    rejects((s) => { s.schema_version = 99; }, 'DEMO_STATE_UNSUPPORTED');
    refuses(() => importDemoState(B.store, null), 'DEMO_STATE_UNSUPPORTED');
    assert.equal(B.store.listAllRuns().length, 0, 'nothing was imported by any refused file');
  } finally { await A.close(); await B.close(); }
});

test('keys never enter a snapshot: key-shaped text and configured keys are refused at export with a clear message', async () => {
  const app = await makeApp(); const ck = await sessions(app);
  try {
    const okId = await startRun(app, ck, validRequest(77), 'T1');
    const bad = await app.api('POST', '/api/runs', { cookie: ck.hiring_manager, body: { request: validRequest(77, { reason_for_hire: `my key is ${KEY} please use it` }) } });
    const badId = bad.body.run.run_id;
    let err = null; try { exportAll(app); } catch (e) { err = e; }
    assert.ok(err instanceof DemoStateError && err.code === 'DEMO_STATE_SECRET', 'export must refuse');
    assert.match(err.message, new RegExp(badId)); assert.match(err.message, /runs.request_json/); assert.match(err.message, /nothing was written/);
    assert.ok(!err.message.includes(KEY), 'the message never echoes the key');
    assert.equal(exportAll(app, { runIds: [okId] }).runs.length, 1, 'the clean run can still be exported with --run');
    // a configured secret is refused even when it has no recognizable shape; an absent one is not
    const odd = await app.api('POST', '/api/runs', { cookie: ck.hiring_manager, body: { request: validRequest(77, { department: 'Marketing hunter2-configured-secret' }) } });
    refuses(() => exportAll(app, { runIds: [odd.body.run.run_id], secrets: ['hunter2-configured-secret'] }), 'DEMO_STATE_SECRET');
    assert.equal(exportAll(app, { runIds: [odd.body.run.run_id], secrets: ['another-value-not-present'] }).runs.length, 1);
  } finally { await app.close(); }
});

test('dry run reports what would happen and changes nothing', async () => {
  const A = await makeApp(); const cA = await sessions(A); const B = await makeApp();
  try {
    const id = await startRun(A, cA, validRequest(77), 'T1');
    const snap = exportAll(A);
    const dry = importDemoState(B.store, clone(snap), { dryRun: true });
    assert.equal(dry.dryRun, true); assert.deepEqual(dry.runs.map((r) => [r.run_id, r.action]), [[id, 'insert']]);
    assert.ok(dry.runs[0].new_rows.step_results > 0);
    assert.equal(B.store.listAllRuns().length, 0);
    importDemoState(B.store, clone(snap));
    await decide(A, cA, id, 'compliance_reviewer', 'E5');
    const next = exportAll(A); const digest = exportAll(B).runs[0].digest;
    const dry2 = importDemoState(B.store, clone(next), { dryRun: true });
    assert.equal(dry2.runs[0].action, 'continue'); assert.ok(dry2.runs[0].new_rows.decisions >= 1 && dry2.runs[0].new_rows.flags >= 1);
    assert.equal(exportAll(B).runs[0].digest, digest, 'a dry-run continuation changed nothing');
  } finally { await A.close(); await B.close(); }
});

test('all-or-nothing: a record the database rejects late in the import leaves nothing behind', async () => {
  const A = await makeApp(); const cA = await sessions(A); const B = await makeApp();
  try {
    await completedT2(A, cA);
    const snap = clone(exportAll(A));
    snap.runs[0].tables.decisions.at(-1).reason = '   ';   // violates the decisions CHECK (non-blank reason); hashes forged to look consistent
    sealRun(snap.runs[0]);
    assert.throws(() => importDemoState(B.store, snap), /CHECK|constraint/i);
    assert.equal(B.store.listAllRuns().length, 0, 'the run row was rolled back too');
    for (const t of ['step_results', 'log_entries', 'flags', 'decisions', 'step_current']) assert.equal(B.store.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n, 0, `${t} rolled back`);
  } finally { await A.close(); await B.close(); }
});

test('snapshot contents: run data only, deterministic, nothing from users, sessions or settings', async () => {
  const app = await makeApp(); const ck = await sessions(app);
  try {
    await completedT2(app, ck);
    await app.api('POST', '/api/settings/provider', { cookie: ck.run_owner, body: { key_for: 'anthropic', api_key: 'memory-only-test-key-123456' } });
    const one = exportAll(app, { now: new Date('2026-11-26T12:00:00Z') }); const two = exportAll(app, { now: new Date('2026-11-27T12:00:00Z') });
    const strip = (s) => ({ ...s, exported_at: null });
    assert.equal(serializeSnapshot(strip(one)), serializeSnapshot(strip(two)), 'deterministic apart from exported_at');
    assert.equal(one.exported_at, '2026-11-26T12:00:00.000Z');
    const text = serializeSnapshot(one);
    for (const banned of ['password_hash', 'token_hash', 'scrypt$', 'app_settings', 'idempotency', 'intake_extractions', 'step_locks', 'memory-only-test-key', 'sessions', 'user_id']) assert.ok(!text.includes(banned), `snapshot must not contain ${banned}`);
    assert.deepEqual(Object.keys(one.runs[0].tables).sort(), [...TABLES].sort());
    assert.ok(!text.includes('"seq"'), 'no database-local numbering');
    const results = one.runs[0].tables.step_results;
    assert.ok(results.every((r, i) => i === 0 || results[i - 1].started_at <= r.started_at), 'rows keep their chronological order');
    assert.equal(typeof results[0].output_json, 'object', 'stored JSON is exported as readable JSON, not escaped strings');
    assert.equal(one.runs[0].run.created_by, 'hiring_manager'); assert.equal(Object.keys(one.runs[0].row_hashes).length, TABLES.length);
    refuses(() => exportAll(app, { runIds: ['R-9999'] }), 'DEMO_STATE_NOT_FOUND');
  } finally { await app.close(); }
});

test('CLI end to end on temp data dirs: seed -> export -> import into a second database -> re-import -> tampered file fails with a clear message', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hpg-demo-'));
  try {
    const d1 = path.join(tmp, 'one'); const d2 = path.join(tmp, 'two'); const file = path.join(tmp, 'snap', 'demo-state.json');
    const env = (dir) => ({ PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HPG_DATA_DIR: dir, HPG_LOG: 'silent', HPG_PROVIDER: 'mock' });
    const run = (script, args, dir) => spawnSync(process.execPath, [path.join(APP_ROOT, 'tools', script), ...args], { cwd: APP_ROOT, env: env(dir), encoding: 'utf8' });

    const seed = run('seed-demo-runs.mjs', [], d1); assert.equal(seed.status, 0, seed.stderr);
    const exp = run('demo-state.mjs', ['export', '--out', file, '--run', 'R-0001,R-0002'], d1);
    assert.equal(exp.status, 0, exp.stderr); assert.match(exp.stdout, /Exported 2 run\(s\)/); assert.match(exp.stdout, /R-0002\s+completed/); assert.match(exp.stdout, /commit and push/);
    assert.ok(fs.existsSync(file)); assert.ok(!fs.readFileSync(file, 'utf8').includes('password_hash'));

    const dry = run('demo-state.mjs', ['import', file, '--dry-run'], d2); assert.equal(dry.status, 0, dry.stderr); assert.match(dry.stdout, /DRY RUN \(nothing changed\)/);
    const imp = run('demo-state.mjs', ['import', file], d2);
    assert.equal(imp.status, 0, imp.stderr); assert.match(imp.stdout, /Imported 2 run\(s\)/); assert.equal((imp.stdout.match(/package verified: yes/g) ?? []).length, 2, imp.stdout); assert.match(imp.stdout, /npm start/);
    const again = run('demo-state.mjs', ['import', file], d2); assert.equal(again.status, 0); assert.match(again.stdout, /already up to date/);

    const tampered = path.join(tmp, 'tampered.json'); const j = JSON.parse(fs.readFileSync(file, 'utf8')); j.runs[0].tables.step_results[0].input_tokens += 5; fs.writeFileSync(tampered, JSON.stringify(j));
    const bad = run('demo-state.mjs', ['import', tampered], path.join(tmp, 'three'));
    assert.equal(bad.status, 1); assert.match(bad.stderr, /changed after export/); assert.match(bad.stderr, /DEMO_STATE_INVALID/);
    const noFile = run('demo-state.mjs', ['import', path.join(tmp, 'missing.json')], d2); assert.equal(noFile.status, 1); assert.match(noFile.stderr, /Could not read/);
    const usage = run('demo-state.mjs', ['nope'], d2); assert.equal(usage.status, 1); assert.match(usage.stderr, /Usage/);
    const empty = run('demo-state.mjs', ['export', '--out', path.join(tmp, 'x.json')], path.join(tmp, 'empty')); assert.equal(empty.status, 1); assert.match(empty.stderr, /no runs to export/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
