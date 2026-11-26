// Plain-language event log: the right sentences, in order, and NEVER a secret or free text. Hermetic: temp dirs, in-memory DB,
// Mock provider, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeApp, validRequest, sessions, fixtureRequest, startRun, approveOpenEscalations, signOff, assemble } from './final-flow.mjs';
import { createEventLog, noEvents } from '../server/logging/events.mjs';
import { loadConfig } from '../server/config/index.mjs';

const PW = 'zzTopSecret-Pw-4821';
const KEY = 'sk-ant-api03-EVENTLOGFAKEKEY1234567890';
const MARKER = 'UNIQUE-FREE-TEXT-MARKER-7731';

const capture = () => { const lines = []; return { lines, sink: { log: (l) => lines.push(l), warn: (l) => lines.push(l) } }; };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hpg-events-'));
const inOrder = (lines, needles) => {
  let at = -1;
  for (const n of needles) {
    const i = lines.findIndex((l, idx) => idx > at && l.includes(n));
    assert.ok(i > at, `expected, in order, a line containing "${n}".\nLines so far:\n${lines.join('\n')}`);
    at = i;
  }
};

test('event logger (unit): line format, newline stripping, redaction, silent, broken sink, file append, unwritable file', () => {
  const { lines, sink } = capture(); const dir = tmp(); const file = path.join(dir, 'sub', 'events.log');
  const ev = createEventLog({ file, sink, getSecrets: () => ['hunter2-secret'], clock: () => new Date('2026-11-26T22:54:20.123Z') });
  ev.say('Hello hunter2-secret\nsk-ant-api03-LEAKYLEAKYLEAKY123 there');
  assert.match(lines[0], /^\[2026-11-26T22:54:20Z\] Hello \[REDACTED\] \[REDACTED\] there$/, 'one line, seconds precision, secrets redacted');
  assert.equal(fs.readFileSync(file, 'utf8'), `${lines[0]}\n`, 'file gets the same line (directory created on demand)');
  ev.say('second'); assert.equal(fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length, 2);

  const quiet = capture(); createEventLog({ file: path.join(dir, 'never.log'), sink: quiet.sink, silent: true }).say('nothing');
  assert.equal(quiet.lines.length, 0); assert.ok(!fs.existsSync(path.join(dir, 'never.log')), 'silent writes neither console nor file');

  assert.doesNotThrow(() => createEventLog({ sink: { log() { throw new Error('boom'); } } }).say('x'), 'a broken sink never breaks the app');
  assert.doesNotThrow(() => noEvents.say('x'));
  const blocker = path.join(dir, 'a-file'); fs.writeFileSync(blocker, 'x');
  const w = capture(); const bad = createEventLog({ file: path.join(blocker, 'events.log'), sink: w.sink });
  assert.doesNotThrow(() => { bad.say('one'); bad.say('two'); });
  assert.equal(w.lines.filter((l) => /could not write/.test(l)).length, 1, 'one console warning, then quiet');
  assert.equal(w.lines.filter((l) => /^\[.*\] (one|two)$/.test(l)).length, 2, 'the console still shows the events');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('config: the event file defaults to <data folder>/events.log and HPG_EVENT_LOG overrides it', () => {
  const d = loadConfig({}, { dataDir: path.join(os.tmpdir(), 'x-data') });
  assert.equal(d.eventLogFile, path.join(os.tmpdir(), 'x-data', 'events.log'));
  assert.equal(loadConfig({ HPG_EVENT_LOG: path.join(os.tmpdir(), 'custom.log') }, { dataDir: 'x' }).eventLogFile, path.join(os.tmpdir(), 'custom.log'));
});

test('a whole T2 flow narrates itself in plain language, in order, and leaks nothing', async () => {
  const { lines, sink } = capture(); const dir = tmp(); const file = path.join(dir, 'events.log');
  const app = await makeApp({ password: '', events: { sink, file } });
  try {
    // first-run password, provider + key
    assert.equal((await app.api('POST', '/api/auth/setup', { body: { password: PW } })).status, 200);
    assert.equal((await app.api('POST', '/api/auth/login', { body: { username: 'viewer', password: 'wrong' } })).status, 401);
    assert.equal((await app.api('POST', '/api/auth/login', { body: { username: PW, password: PW } })).status, 401, 'a password typed into the username box');
    const ck = {};
    for (const role of ['hiring_manager', 'run_owner', 'compensation_reviewer', 'compliance_reviewer']) {
      const r = await app.api('POST', '/api/auth/login', { body: { username: role, password: PW } }); ck[role] = r.headers.get('set-cookie').split(';')[0];
    }
    assert.equal((await app.api('POST', '/api/settings/provider', { cookie: ck.run_owner, body: { key_for: 'anthropic', api_key: 'short' } })).status, 400);
    assert.equal((await app.api('POST', '/api/settings/provider', { cookie: ck.run_owner, body: { key_for: 'anthropic', api_key: KEY } })).status, 200);
    assert.equal((await app.api('POST', '/api/settings/provider', { cookie: ck.run_owner, body: { provider: 'mock' } })).status, 200);
    assert.equal((await app.api('POST', '/api/settings/provider', { cookie: ck.run_owner, body: { clear_key_for: 'anthropic' } })).status, 200);
    assert.equal((await app.api('POST', '/api/settings/provider', { cookie: ck.run_owner, body: { provider: 'skynet' } })).status, 400);
    // prefill (free text must never be logged)
    assert.equal((await app.api('POST', '/api/intake/extract', { cookie: ck.hiring_manager, body: { text: `Hire a Data Analyst in Charlotte, NC. ${MARKER}` } })).status, 200);
    assert.equal((await app.api('POST', '/api/intake/extract', { cookie: ck.hiring_manager, body: { text: `Evaluate Jordan Rivera, our internal candidate. ${MARKER}` } })).status, 422);

    // the run itself (reason_for_hire carries the marker, the key and the password)
    const request = { ...(await fixtureRequest(app, ck.viewer ? ck : { ...ck, viewer: ck.hiring_manager }, 'T2')), reason_for_hire: `${MARKER} ${KEY} ${PW}` };
    const id = await startRun(app, ck, request, 'T2');
    await approveOpenEscalations(app, ck, id);
    assert.equal((await signOff(app, ck, id)).status, 200);
    assert.equal((await assemble(app, ck, id)).status, 200);
    assert.equal((await fetch(`${app.base}/api/runs/${id}/package.pdf`, { headers: { Cookie: ck.run_owner } })).status, 200);
    await app.api('POST', '/api/auth/logout', { cookie: ck.run_owner });

    inOrder(lines, [
      'Demo password was set (first-run setup',
      'Sign-in failed for viewer: wrong password or unknown user.',
      'Sign-in failed for an unknown user name: wrong password or unknown user.',
      'Signed in: hiring_manager (hiring manager).', 'Signed in: run_owner (run owner).',
      'API key for anthropic was rejected as too short or invalid; nothing was saved.',
      'API key for anthropic saved successfully (memory only',
      'AI provider changed to mock.',
      'API key for anthropic cleared.',
      'Provider settings change was refused (BAD_PROVIDER).',
      'Plain-English prefill used by hiring_manager: ',
      'Plain-English prefill used by hiring_manager: screened out',
      `Run ${id} created by hiring_manager (hiring manager) from test case T2.`,
      'Step 1 Intake started on R-0001 (attempt 1) using mock (mock-1).',
      'Step 1 Intake model call succeeded (mock mock-1):',
      'Step 1 Intake passed on R-0001.',
      'Step 2 Market pay analyst started', 'Step 2 Market pay analyst passed on R-0001.',
      'Step 4 Bias & compliance reviewer finished and raised an escalation on R-0001.',
      'Step 8 Red-team critic passed on R-0001.',
      'Run R-0001 is now waiting for human decisions.',
      'hiring manager (hiring_manager) recorded "approve" on E1 for R-0001.',
      'compensation reviewer (compensation_reviewer) recorded "approve" on E1 for R-0001.',
      'All assigned roles agreed on E1 for R-0001; the flag was cleared.',
      'compliance reviewer (compliance_reviewer) recorded "approve" on E5 for R-0001.',
      'Final sign-off recorded by run_owner (run owner) for R-0001; the run is ready for Step 10.',
      'Step 10 Package assembler started on R-0001',
      'Step 10 Package assembler completed on R-0001.', 'Run R-0001 is complete.',
      'Final package assembled for R-0001:',
      'Final package PDF for R-0001 was downloaded by run_owner.',
      'Signed out: run_owner.',
    ]);
    assert.ok(lines.some((l) => /^\[.*\] Final package assembled for R-0001: \d+ figures, integrity verified: yes\.$/.test(l)), 'package sentence has the figure count and the integrity result');
    assert.ok(lines.some((l) => /Plain-English prefill used by hiring_manager: \d+ field\(s\) filled\.$/.test(l)), 'prefill narrated with a count only');
    assert.match(lines.find((l) => l.includes('model call succeeded')), /\d+ tokens in, \d+ out, \d+ ms\./, 'token and time numbers are narrated');

    // NOTHING secret or free-text anywhere: console lines or the file
    const fileText = fs.readFileSync(file, 'utf8'); const all = `${lines.join('\n')}\n${fileText}`;
    for (const bad of [PW, KEY, 'EVENTLOGFAKEKEY', MARKER, 'Jordan', 'Rivera', 'Data Analyst', 'Backfill', 'sk-ant-api03', 'set-cookie', 'hpg_session', '$56,000', 'Marketing Analyst']) assert.ok(!all.includes(bad), `event log must not contain "${bad}"`);
    assert.equal(fileText.trim().split('\n').length, lines.length, 'file mirrors the console line for line');
    for (const l of lines) assert.match(l, /^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\] \S/, `well-formed line: ${l}`);
  } finally { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('failures and recovery are narrated: provider failure, retries, manual retry, K4 stop and continuation, K1 restart, K3 stop', async () => {
  const { lines, sink } = capture();
  const app = await makeApp({ overrides: { tokenCap: 3000, tokenCapMax: 40000 }, events: { sink } }); const ck = await sessions(app);
  try {
    app.providers.mock.injectFailure('transport', 2);
    const id = await startRun(app, ck, validRequest(77), 'T1');
    inOrder(lines, [
      'Step 1 Intake started on R-0001 (attempt 1)', 'Step 1 Intake model call failed (mock): PROVIDER_TRANSPORT, retryable: yes.', 'Step 1 Intake attempt 1 on R-0001 failed (PROVIDER_TRANSPORT).',
      'Retrying Step 1 Intake on R-0001: attempt 2 of 3 (reason: PROVIDER_TRANSPORT).', 'Step 1 Intake started on R-0001 (attempt 2)',
      'Retrying Step 1 Intake on R-0001: attempt 3 of 3', 'Step 1 Intake started on R-0001 (attempt 3)', 'Step 1 Intake passed on R-0001.',
    ]);
    // K4 stop (tiny cap) then Run Owner continuation
    assert.equal(app.store.getRun(id).status, 'killed');
    inOrder(lines, ['stopped: the token cap was reached after Step']);
    assert.equal((await app.api('POST', `/api/runs/${id}/continue`, { cookie: ck.run_owner, body: { token_cap: 40000, reason: 'ok' } })).status, 200);
    inOrder(lines, ['Run Owner run_owner continued R-0001 with a per-run token cap of 40000.']);

    // no credit -> failed run, then manual retry
    app.providers.mock.injectFailure('no_credit', 1);
    const second = (await app.api('POST', '/api/runs', { cookie: ck.hiring_manager, body: { request: validRequest(77) } })).body.run.run_id;
    inOrder(lines, [`Run ${second} failed at Step 1 Intake (PROVIDER_NO_CREDIT)`]);
    assert.equal((await app.api('POST', `/api/runs/${second}/retry`, { cookie: ck.hiring_manager })).status, 200);
    inOrder(lines, ['Manual retry of Step 1 Intake on R-0002 was requested by hiring_manager.']);

    // K3 stop
    const k3 = (await app.api('POST', '/api/runs', { cookie: ck.hiring_manager, body: { request: { ...validRequest(77), resume: 'x.pdf' } } })).body.run.run_id;
    inOrder(lines, [`Step 1 Intake stopped ${k3}: K3.`]);
    assert.equal((await app.api('POST', `/api/runs/${k3}/k3-review`, { cookie: ck.compliance_reviewer, body: { decision: 'confirm', reason: 'Confirmed.' } })).status, 200);
    inOrder(lines, [`K3 review on ${k3}: confirm by compliance_reviewer (compliance reviewer).`]);
    assert.ok(!lines.join('\n').includes('x.pdf'), 'no request content in the log');
  } finally { await app.close(); }
});

test('request edits and K1 restarts are narrated', async () => {
  const { lines, sink } = capture();
  const app = await makeApp({ blocks: ['M1'], events: { sink } }); const ck = await sessions(app);
  try {
    const bad = validRequest(77); delete bad.location;
    const id = (await app.api('POST', '/api/runs', { cookie: ck.hiring_manager, body: { request: bad } })).body.run.run_id;
    inOrder(lines, ['Step 1 Intake returned the request for correction on R-0001.', 'Run R-0001 was returned to the requester for correction.']);
    assert.equal((await app.api('POST', `/api/runs/${id}/request`, { cookie: ck.hiring_manager, body: { request: validRequest(77) } })).status, 200);
    inOrder(lines, ['Request for R-0001 was edited and resubmitted by hiring_manager.', 'Step 1 Intake passed on R-0001.']);

    const state = { defect: true };
    app.orchestrator.registerStep({ step: 2, agent: 'Faulty', instructionKb: 'KB-AGT-01-v1', kbRefs: ['KB-REQ-v1'], validateOutput: () => [], async run() { return { output: { pay: { value: 9, ref: state.defect ? 'S7' : 'REQ.budget_max' } } }; } });
    const actor = { username: 'hiring_manager', role: 'hiring_manager' };
    await app.orchestrator.executeStep(id, 2, { actor });
    inOrder(lines, ['stopped R-0001: K1.']);
    state.defect = false;
    assert.equal((await app.api('POST', `/api/runs/${id}/restart`, { cookie: ck.run_owner, body: { from_step: 2, reason: 'fixed' } })).status, 200);
    inOrder(lines, ['Run Owner run_owner restarted R-0001 from Step 2 after a K1 stop.']);
  } finally { await app.close(); }
});

test('an unwritable event file never breaks requests; HPG_LOG=silent writes nothing; the file path is configurable', async () => {
  const dir = tmp(); const blocker = path.join(dir, 'blocked'); fs.writeFileSync(blocker, 'x');
  const w = capture();
  const broken = await makeApp({ events: { sink: w.sink, file: path.join(blocker, 'events.log') } });
  try {
    const ck = await sessions(broken);
    const r = await broken.api('POST', '/api/runs', { cookie: ck.hiring_manager, body: { request: validRequest(77) } });
    assert.equal(r.status, 201, 'the run still works with an unwritable event file');
    assert.equal(w.lines.filter((l) => /could not write/.test(l)).length, 1);
    assert.ok(w.lines.some((l) => l.includes('Run R-0001 created')), 'the console still gets the events');
  } finally { await broken.close(); }

  // default test environment: HPG_LOG=silent and nothing injected -> no console, no file, even with a configured path
  const silentFile = path.join(dir, 'silent.log');
  const quiet = await makeApp({ overrides: { eventLogFile: silentFile } });
  try {
    const ck = await sessions(quiet);
    await quiet.api('POST', '/api/runs', { cookie: ck.hiring_manager, body: { request: validRequest(77) } });
    assert.ok(!fs.existsSync(silentFile), 'silent mode writes no file');
    assert.equal(quiet.events.file, silentFile, 'but the configured path is the one that would be used');
  } finally { await quiet.close(); }

  // injected file path is honored
  const custom = path.join(dir, 'nested', 'custom-events.log');
  const c = capture(); const app = await makeApp({ events: { sink: c.sink, file: custom } });
  try { const ck = await sessions(app); await app.api('POST', '/api/auth/logout', { cookie: ck.viewer }); } finally { await app.close(); }
  assert.match(fs.readFileSync(custom, 'utf8'), /Signed in: viewer \(viewer\)\./);
  fs.rmSync(dir, { recursive: true, force: true });
});
