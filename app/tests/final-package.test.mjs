// Step 10 Package Assembler, the Final Package API, PDF export, integrity checks and post-sign-off visibility.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, validRequest, sessions, fixtureRequest, startRun, approveOpenEscalations, signOff, assemble, completeRun, runDetail, readPdf } from './final-flow.mjs';
import { REQUEST_FIELD_NAMES, traceCheck } from '../contracts/index.mjs';
import { buildTraceRegistry } from '../server/registers/index.mjs';
import { verifyPackageOutput, renderSummary, textFactsFor, step10MockResponder, validateStep10Output } from '../server/steps/step10/index.mjs';
import { FORMATTERS, display, formatDate } from '../server/steps/step10/format.mjs';
import { buildFigures, verifyFigures, figureSpecs } from '../server/steps/step10/figures.mjs';
import { clean, wrap, textWidth, createPdf } from '../server/export/pdf.mjs';

const literals = (r) => [r.title, r.level, r.department, r.location.city, r.location.state];

test('T1 end to end: request -> Steps 1-9 -> sign-off -> Step 10 completes the run with a verified package', async () => {
  const app = await makeApp(); const ck = await sessions(app);
  try {
    const { id, detail, pkg } = await completeRun(app, ck, await fixtureRequest(app, ck, 'T1'), 'T1');
    assert.equal(detail.run.status, 'completed'); assert.equal(detail.run.package_ready, true);
    assert.equal(detail.steps[9].status, 'completed'); assert.equal(detail.steps[9].current.model_id, 'mock-1');
    assert.deepEqual(detail.steps.map((s) => s.status), ['passed', 'passed', 'passed', 'escalated', 'passed', 'passed', 'passed', 'passed', 'passed', 'completed']);
    const out = pkg.package;
    assert.deepEqual(validateStep10Output(out), []);
    assert.deepEqual(Object.keys(out), ['final_plan', 'one_page_summary', 'run_summary'], 'frozen Step 10 output keys');
    assert.deepEqual(out.final_plan.sections.map((s) => [s.number, s.title]), [[1, 'Market pay benchmark'], [2, 'Job posting'], [3, 'Sourcing strategy'], [4, 'Interview plan'], [5, 'Timeline and cost'], [6, 'Human decisions and sign-off']]);
    assert.deepEqual(pkg.integrity, { verified: true, errors: [] });
    assert.equal(out.final_plan.approval.status, 'Approved'); assert.equal(out.final_plan.approval.role, 'run_owner');
    assert.ok(Object.keys(out.final_plan.figures).length >= 20);
    assert.match(out.one_page_summary.text, /\$68,000 to \$82,000/); assert.match(out.one_page_summary.text, /\$82,930/);
    assert.doesNotMatch(out.one_page_summary.text, /\{\{|\}\}/);
    // the six plan sections render stored data (T1 default Mock Step 4 raises E5, decided by compliance)
    const t = JSON.stringify(out.final_plan.sections);
    assert.match(t, /Charlotte-Concord-Gastonia/); assert.match(t, /E5/); assert.match(t, /Structured interview/);
    assert.equal(app.store.getRun(id).status, 'completed');
  } finally { await app.close(); }
});

test('T2: below-market budget -> E1 decided by both roles, two scenarios, C4 in the package; draft-policy wording is kept on record but never displayed', async () => {
  const app = await makeApp(); const ck = await sessions(app);
  try {
    const { pkg } = await completeRun(app, ck, await fixtureRequest(app, ck, 'T2'), 'T2');
    const plan = pkg.package.final_plan; const sec5 = JSON.stringify(plan.sections[4]); const sec6 = plan.sections[5].blocks.find((b) => b.type === 'table');
    assert.equal(plan.figures.c4_gap.display, '-26.4%'); assert.equal(plan.figures.c4_gap.ref, 'C4');
    assert.match(sec5, /Budget maintained/); assert.match(sec5, /Budget reconsidered/, 'two planning scenarios');
    assert.deepEqual(sec6.rows.map((r) => [r[0].text, r[3].text]).sort(), [['E1', 'Compensation reviewer'], ['E1', 'Hiring manager'], ['E5', 'Compliance reviewer']]);
    assert.ok(plan.draft_notices.some((n) => n.id === 'KB-COST-v2'), 'the approval status of planning inputs stays on record in the stored package (DEC-71)');
    assert.doesNotMatch(JSON.stringify(plan.sections), /draft|proposed|team approval|classroom/i, 'no draft/approval wording is displayed in any section');
    assert.doesNotMatch(JSON.stringify(pkg.package.one_page_summary), /draft|proposed|team approval|classroom/i);
    assert.deepEqual(pkg.integrity.errors, []);
  } finally { await app.close(); }
});

test('Step 10 is refused until required decisions and final sign-off exist (and is never a model failure)', async () => {
  const app = await makeApp(); const ck = await sessions(app);
  try {
    const id = await startRun(app, ck, await fixtureRequest(app, ck, 'T2'), 'T2');
    assert.equal((await runDetail(app, ck, id)).run.status, 'awaiting_human');
    // forced into Step 10 without sign-off: the step's own precondition refuses
    app.store.updateRun(id, { status: 'running', current_step: 10 });
    let r = await assemble(app, ck, id, 'hiring_manager'); assert.equal(r.status, 409); assert.equal(r.body.error.code, 'NOT_SIGNED_OFF');
    assert.equal(app.store.listStepResults(id, 10).length, 0, 'a refusal creates no step result and spends no tokens');
    assert.equal(app.providers.mock.calls.filter((c) => c.step === 10).length, 0);
    app.store.updateRun(id, { status: 'awaiting_human', current_step: 9 });
    await approveOpenEscalations(app, ck, id); assert.equal((await signOff(app, ck, id)).status, 200);

    app.store.raiseFlag(id, { code: 'E2', raised_by_step: 2 });
    r = await assemble(app, ck, id); assert.equal(r.body.error.code, 'OPEN_ESCALATIONS');
    app.store.clearFlag(id, app.store.listFlags(id).find((f) => f.code === 'E2').flag_id, { cleared_by: 'compensation_reviewer', reason: 'test cleanup' });

    const attempt = app.store.nextAttempt(id, 8); const now = new Date().toISOString();
    app.store.insertStepResult({ run_id: id, step: 8, attempt, revision: 1, status: 'sent_back', output: { verdict: 'send_back', step: 3, issue: 'x', checks: [] }, started_at: now, finished_at: now });
    app.store.setCurrent(id, 8, attempt, 1);
    r = await assemble(app, ck, id); assert.equal(r.body.error.code, 'CRITIC_NOT_APPROVED');
    const a2 = app.store.nextAttempt(id, 8);
    app.store.insertStepResult({ run_id: id, step: 8, attempt: a2, revision: 1, status: 'passed', output: { verdict: 'approve', step: null, issue: null, checks: [] }, started_at: now, finished_at: now });
    app.store.setCurrent(id, 8, a2, 1);

    app.store.addDecision(id, { escalation_id: 'F1', decision: 'reject', decided_by: 'compensation_reviewer', role: 'compensation_reviewer', reason: 'Rejecting for the test.' });
    r = await assemble(app, ck, id); assert.equal(r.body.error.code, 'PLAN_REJECTED');
    assert.equal(app.store.getRun(id).status, 'running', 'the run is untouched by a refusal');
  } finally { await app.close(); }
});

test('duplicate and concurrent Step 10 requests never create a second package', async () => {
  const app = await makeApp(); const ck = await sessions(app);
  try {
    const id = await startRun(app, ck, validRequest(77), 'T1'); await approveOpenEscalations(app, ck, id); await signOff(app, ck, id);
    let release; const gate = new Promise((r) => { release = r; });
    const good = step10MockResponder();
    app.providers.mock.registerResponder(10, async (env) => { await gate; return good(env); });
    const first = assemble(app, ck, id);
    await new Promise((r) => setTimeout(r, 60));
    const second = await assemble(app, ck, id, 'hiring_manager');
    assert.equal(second.status, 409); assert.equal(second.body.error.code, 'STEP_BUSY');
    release();
    assert.equal((await first).status, 200);
    const again = await assemble(app, ck, id);
    assert.equal(again.status, 200); assert.equal(again.body.replayed, true);
    assert.equal(app.store.listStepResults(id, 10).filter((r) => r.status === 'completed').length, 1);
    assert.equal(app.store.listStepResults(id, 10).length, 1);
  } finally { await app.close(); }
});

test('authorization after sign-off: Run Owner and deciders can see the run; only submitter/owner can assemble; strangers get 404', async () => {
  const app = await makeApp(); const ck = await sessions(app);
  try {
    const id = await startRun(app, ck, await fixtureRequest(app, ck, 'T2'), 'T2'); await approveOpenEscalations(app, ck, id); await signOff(app, ck, id);
    assert.equal((await app.api('GET', `/api/runs/${id}`, { cookie: ck.run_owner })).status, 200, 'Run Owner keeps access after signing off (was 404 before this fix)');
    assert.equal((await app.api('GET', `/api/runs/${id}`, { cookie: ck.compliance_reviewer })).status, 200, 'a role that decided keeps access');
    assert.equal((await app.api('GET', `/api/runs/${id}`, { cookie: ck.viewer })).status, 404);
    assert.equal((await assemble(app, ck, id, 'compliance_reviewer')).status, 403);
    assert.equal((await assemble(app, ck, id, 'viewer')).status, 404);
    assert.equal((await app.api('GET', `/api/runs/${id}/package`, { cookie: ck.run_owner })).body.error.code, 'PACKAGE_NOT_READY');
    assert.equal((await assemble(app, ck, id, 'run_owner')).status, 200);
    assert.equal((await app.api('GET', `/api/runs/${id}/package`, { cookie: ck.viewer })).status, 404);
    assert.equal((await app.api('GET', `/api/runs/${id}/package.pdf`, { cookie: ck.viewer })).status, 404);
    assert.equal((await app.api('GET', `/api/runs/${id}/package`)).status, 401);
    assert.equal((await app.api('GET', `/api/runs/${id}/package`, { cookie: ck.compliance_reviewer })).status, 200);
  } finally { await app.close(); }
});

test('no numeric drift: every figure is recomputed from stored data; tampering and later drift are detected', async () => {
  const app = await makeApp(); const ck = await sessions(app);
  try {
    const { id, pkg } = await completeRun(app, ck, await fixtureRequest(app, ck, 'T2'), 'T2');
    const data = app.orchestrator.packageData(id); const good = pkg.package;
    assert.deepEqual(verifyPackageOutput(good, data), []);
    const tamper = (mutate) => { const o = structuredClone(good); mutate(o); return verifyPackageOutput(o, data); };
    assert.match(tamper((o) => { o.final_plan.figures.c7_cost_per_hire.value += 1; }).join(), /c7_cost_per_hire: package value/);
    assert.match(tamper((o) => { o.final_plan.figures.bls_p50.display = '$99,999'; }).join(), /bls_p50: display/);
    assert.match(tamper((o) => { o.final_plan.figures.c4_gap.ref = 'C1'; }).join(), /c4_gap: ref/);
    assert.match(tamper((o) => { delete o.final_plan.figures.c5_channel_cost; }).join(), /c5_channel_cost: figure missing/);
    assert.match(tamper((o) => { o.final_plan.figures.invented = { key: 'invented', value: 1, ref: 'C1', format: 'money', display: '$1', source: { calc: 'C1' } }; }).join(), /invented: figure has no stored source/);
    assert.match(tamper((o) => { o.final_plan.figures.pay_min.source = { req: 'budget_max' }; }).join(), /pay_min: source differs/);
    assert.match(tamper((o) => { o.one_page_summary.text += ' Extra $1,000.'; }).join(), /summary: stored text differs/);
    assert.match(tamper((o) => { o.one_page_summary.template = o.one_page_summary.template.replace('{{bls_p50}}', '$82,930'); }).join(), /summary: .*not a placeholder/);
    // K1 trace over the whole package: every {value, ref} resolves against the registers
    assert.deepEqual(traceCheck(good, buildTraceRegistry(app.store, id, app.kb, REQUEST_FIELD_NAMES)), []);
    // later drift in the stored data (a newer C7 row) is detected by the integrity check, and the PDF is refused
    assert.deepEqual(app.orchestrator.verifyPackage(id), { verified: true, errors: [] });
    app.store.addCalculation(id, { calc_id: 'C7', formula: 'drift', inputs_refs: ['C5', 'C8', 'KB-COST-v2'], result: 99999 });
    const v = app.orchestrator.verifyPackage(id);
    assert.equal(v.verified, false); assert.match(v.errors.join(), /c7_cost_per_hire/);
    const view = await app.api('GET', `/api/runs/${id}/package`, { cookie: ck.run_owner }); assert.equal(view.body.integrity.verified, false);
    const pdf = await app.api('GET', `/api/runs/${id}/package.pdf`, { cookie: ck.run_owner }); assert.equal(pdf.status, 409); assert.equal(pdf.body.error.code, 'PACKAGE_STALE');
  } finally { await app.close(); }
});

test('the model can never put a number into the summary: a template with its own digits fails, retries, then recovers', async () => {
  const app = await makeApp(); const ck = await sessions(app);
  try {
    const id = await startRun(app, ck, validRequest(77), 'T1'); await approveOpenEscalations(app, ck, id); await signOff(app, ck, id);
    const good = step10MockResponder();
    app.providers.mock.registerResponder(10, (env) => { const o = good(env); o.output.summary_template += ' Cost per hire is about 1,200 dollars.'; return o; });
    const r = await assemble(app, ck, id);
    assert.equal(r.status, 502); assert.equal(r.body.error.code, 'STEP_FAILED');
    const rows = app.store.listStepResults(id, 10);
    assert.deepEqual(rows.map((x) => x.status), ['failed', 'failed', 'failed'], 'schema retry up to 2 times');
    assert.match(JSON.stringify(rows[0].output.validation), /not a placeholder/);
    assert.equal(app.store.getCurrentResult(id, 10), null, 'nothing was accepted');
    assert.equal(app.store.getRun(id).status, 'failed');
    app.providers.mock.registerResponder(10, good);
    const retry = await app.api('POST', `/api/runs/${id}/retry`, { cookie: ck.run_owner });
    assert.equal(retry.status, 200); assert.equal(retry.body.run.status, 'completed');
    assert.equal(app.orchestrator.verifyPackage(id).verified, true);
    const u = (await app.api('GET', `/api/runs/${id}/log`, { cookie: ck.run_owner })).body.usage;
    assert.equal(u.sum_matches_total, true, 'failed attempts are billed and reconciled');
  } finally { await app.close(); }
});

test('renderSummary rules (unit): placeholders only, required ones present, no stray digits, $ or %', async () => {
  const app = await makeApp(); const ck = await sessions(app);
  try {
    const { id } = await completeRun(app, ck, validRequest(77), 'T1');
    const data = app.orchestrator.packageData(id); const figures = buildFigures(data); const facts = textFactsFor(data); const lit = literals(data.request);
    const req = '{{budget_min}} {{budget_max}} {{bls_p50}} {{c4_gap}} {{projected_start}} {{c7_cost_per_hire}}';
    const ok = renderSummary(`Plan for the role. ${req}.`, { figures, textFacts: facts, literals: lit });
    assert.deepEqual(ok.errors, []); assert.match(ok.text, /\$68,000 \$82,000 \$82,930 -9\.6% /); assert.doesNotMatch(ok.text, /\{\{/);
    const bad = (t) => renderSummary(t, { figures, textFacts: facts, literals: lit }).errors.join(' | ');
    assert.match(bad(`${req} about 12 people`), /not a placeholder/);
    assert.match(bad(`${req} up 5%`), /not a placeholder/);
    assert.match(bad(`${req} $5`), /not a placeholder/);
    assert.match(bad(`${req} {{made_up_figure}}`), /unknown placeholder/);
    assert.match(bad('{{budget_min}} only'), /must use \{\{budget_max\}\}/);
    assert.match(bad(`${req} {{broken`), /malformed|not a placeholder/);
    assert.match(bad(''), /non-empty/); assert.match(bad(`${'x '.repeat(1000)} ${req}`), /too long/);
    assert.deepEqual(renderSummary(`${data.request.title} ${req}`, { figures, textFacts: facts, literals: lit }).errors, [], 'role title is allowed text');
    assert.deepEqual(validateStep10Output({}), ['missing output key: final_plan', 'missing output key: one_page_summary', 'missing output key: run_summary']);
  } finally { await app.close(); }
});

test('figures and formatting (unit): Section 21.6 display conventions and provenance', () => {
  assert.equal(FORMATTERS.money(82930), '$82,930'); assert.equal(FORMATTERS.money(1149.6), '$1,150'); assert.equal(FORMATTERS.money(-5), '-$5');
  assert.equal(FORMATTERS.percent_signed(-26.444), '-26.4%'); assert.equal(FORMATTERS.percent_signed(5), '+5.0%'); assert.equal(FORMATTERS.percent(0.0844), '0.1%');
  assert.equal(FORMATTERS.weeks(1), '1 week'); assert.equal(FORMATTERS.weeks(2), '2 weeks'); assert.equal(FORMATTERS.hours(15), '15 hours'); assert.equal(FORMATTERS.hours(7.25), '7.3 hours'); assert.equal(FORMATTERS.minutes(30), '30 min');
  assert.equal(formatDate('2027-01-07'), 'January 7, 2027'); assert.equal(formatDate('not a date'), 'not a date');
  assert.throws(() => display('money', NaN)); assert.throws(() => display('nope', 1));
  const data = { request: { budget_min: 1, budget_max: 2, headcount: 1 }, steps: {}, calcs: {} };
  assert.throws(() => buildFigures(data), /missing/, 'a required stored value that is absent is an error, never a default');
  assert.ok(figureSpecs(data).every((s) => s.source && s.label && s.format));
  assert.match(verifyFigures({}, data).join(), /stored value missing/);
  assert.deepEqual(verifyFigures(null, data), ['package has no figure table']);
});

test('PDF export: valid structure, all six sections and the stored numbers, ASCII only, advisory footer', async () => {
  const app = await makeApp(); const ck = await sessions(app);
  try {
    const { id, pkg } = await completeRun(app, ck, await fixtureRequest(app, ck, 'T2'), 'T2');
    const res = await fetch(`${app.base}/api/runs/${id}/package.pdf`, { headers: { Cookie: ck.run_owner } });
    assert.equal(res.status, 200); assert.equal(res.headers.get('content-type'), 'application/pdf');
    assert.match(res.headers.get('content-disposition'), /hiring-plan-R-0001\.pdf/);
    const buf = Buffer.from(await res.arrayBuffer());
    assert.equal(Number(res.headers.get('content-length')), buf.length);
    const pdf = readPdf(buf);
    assert.deepEqual(pdf.errors, []); assert.equal(pdf.header, '%PDF-1.4'); assert.equal(pdf.nonAscii, false);
    assert.equal(pdf.pages, pdf.pageObjects); assert.ok(pdf.pages >= 3, `pages=${pdf.pages}`);
    const text = pdf.text.join('\n');
    for (const s of ['Hiring plan: Marketing Analyst', 'One-page summary', '1. Market pay benchmark', '2. Job posting', '3. Sourcing strategy', '4. Interview plan', '5. Timeline and cost', '6. Human decisions and sign-off', 'Appendix', 'Run summary']) assert.ok(text.includes(s), `PDF text lacks "${s}"`);
    for (const f of ['bls_p50', 'c4_gap', 'c7_cost_per_hire', 'budget_min', 'budget_max']) assert.ok(text.includes(pkg.package.final_plan.figures[f].display), `PDF lacks stored figure ${f}`);
    assert.ok(text.includes('Advisory only: does not publish jobs or contact candidates'), 'advisory boundary on every page footer');
    assert.ok(text.includes(`Page 1 of ${pdf.pages}`) && text.includes(`Page ${pdf.pages} of ${pdf.pages}`));
    assert.ok(!/undefined|\[object Object\]|NaN/.test(text), 'no rendering leaks');
  } finally { await app.close(); }
});

test('demo seeder: clean, below-market and caught-bias demo runs complete through the real orchestrator with verified packages', async () => {
  const { seedDemoRuns } = await import('../tools/seed-demo-runs.mjs');
  const app = await makeApp(); const ck = await sessions(app);
  try {
    const res = await seedDemoRuns(app);
    assert.deepEqual(res.map((r) => [r.test_case, r.status, r.package_verified]), [['T1', 'completed', true], ['T2', 'completed', true], ['T3', 'completed', true]]);
    const list = (await app.api('GET', '/api/runs', { cookie: ck.run_owner })).body.runs;
    assert.equal(list.filter((r) => r.status === 'completed').length, 3, 'the Run Owner sees all three stored demo runs');
    assert.equal((await app.api('GET', `/api/runs/${res[1].run_id}/package.pdf`, { cookie: ck.run_owner })).status, 200);
  } finally { await app.close(); }
});

test('PDF writer (unit): ASCII cleaning, wrapping, escaping, multi-page tables', () => {
  assert.equal(clean('café “quoted” – dash → ≤ •'), 'cafe "quoted" - dash -> <= -');
  assert.equal(clean('emoji 😀'), 'emoji ?');
  for (const l of wrap('word '.repeat(80), 200, 10)) assert.ok(textWidth(l, 10) <= 200 + 1);
  assert.ok(wrap('x'.repeat(300), 100, 10).every((l) => textWidth(l, 10) <= 101), 'over-long words are broken');
  const pdf = createPdf({ title: 'T (with) parens \\ slash', footer: 'f' });
  pdf.heading('Heading (1)', 1); pdf.paragraph('Para with ( and ) and \\ backslash.');
  pdf.table(['A', 'B'], Array.from({ length: 120 }, (_, i) => [`row ${i}`, `value ${i}`]));
  const parsed = readPdf(pdf.build());
  assert.deepEqual(parsed.errors, []); assert.ok(parsed.pages >= 3, 'table breaks across pages');
  assert.ok(parsed.text.includes('Heading (1)') && parsed.text.includes('Para with ( and ) and \\ backslash.'));
  assert.equal(parsed.text.filter((t) => t === 'A').length, parsed.pages, 'table header repeats on every page it spans');
});
