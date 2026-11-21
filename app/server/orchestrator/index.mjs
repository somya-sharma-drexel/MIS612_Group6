// Orchestrator: the ONLY component that invokes a step, validates its output, runs deterministic checks and writes
// application state (Section 4.2, 24.7). One step per invocation; agents never call each other or persistence.
//
// Step definition contract (what Members 2/3 register via registerStep):
//   { step: <2-10>, agent: '<name>', instructionKb: 'KB-AGT-nn-v#', kbRefs: ['KB-...'],
//     validateOutput(output) -> string[]   (empty = valid)
//     async run(ctx) -> { output, stepStatus?, flags_raised?[{code,message}], sources?[], calculations?[],
//                         summary?, retrieved?, flags_cleared? (agent attempts to clear -> K2) } }
// ctx: { run, step, attempt, revision (business revision; Steps 3/4 posting revision), request, now, kb, validationErrors, webSearchAllowed,
//        callModel(partialEnvelope), upstream(step), openFlags(), kill(id, reason, evidence) }
//        latestResult(step), registeredSources(), calculations()   [read-only views, added by Member 2]
import {
  assertTransition, buildRequestEnvelope, validateRequestEnvelope, validateResponseEnvelope, utcNow,
  STEPS, REQUEST_FIELD_NAMES, ESCALATIONS, CONTRACT_VERSION, traceCheck, STEP_MAX, RERUN_ON_CHANGE,
} from '../../contracts/index.mjs';
import { KillError, OrchestratorError, SchemaError } from './errors.mjs';
import { costFor, PRICING_VERSION } from './pricing.mjs';
import { commitSources, commitCalculations, raiseFlags, buildTraceRegistry } from '../registers/index.mjs';
import { ProviderError } from '../providers/errors.mjs';

export const AUTO_RETRY_LIMIT = 2; // Section 21.11: up to 2 automatic retries

export class Orchestrator {
  constructor({ store, kb, providers, audit, logger, config, clock = () => new Date() }) {
    Object.assign(this, { store, kb, providers, audit, logger, config, clock });
    this.steps = new Map();
    this.store.setRouting(Object.fromEntries(Object.entries(ESCALATIONS).map(([k, v]) => [k, v.decision_roles])));
  }

  registerStep(def) {
    if (!STEPS[def.step]) throw new Error(`Unknown step ${def.step}`);
    if (this.steps.has(def.step)) throw new Error(`Step ${def.step} already registered`);
    this.steps.set(def.step, def);
  }
  hasStep(n) { return this.steps.has(n); }

  // ---------------------------------------------------------------- runs
  createRun({ actor, request, test_case_id = null, idempotencyKey = null }) {
    if (idempotencyKey) {
      const existing = this.store.getIdempotent(actor.username, idempotencyKey);
      if (existing) return { run: this.store.getRun(existing), replayed: true };
    }
    const run = this.store.tx(() => {
      const prompts = Object.fromEntries([...this.steps.values()].map((d) => [String(d.step), d.instructionKb]));
      const kbUsed = [...new Set([...this.steps.values()].flatMap((d) => d.kbRefs))];
      const r = this.store.createRun({
        created_by: actor.username, request, test_case_id,
        prompt_versions: { prompts, kb: kbUsed, app_version: this.config.appVersion, contract_version: CONTRACT_VERSION, pricing_version: PRICING_VERSION },
      });
      if (idempotencyKey) this.store.putIdempotent(actor.username, idempotencyKey, r.run_id);
      this.audit.entry({ run_id: r.run_id, step: 1, agent: 'platform', timestamp: utcNow(this.clock()), asked_by: actor.username,
        retrieved: { test_case_id }, answer_summary: 'Run created from submitted request.', next_action: 'execute step 1' });
      return r;
    });
    return { run, replayed: false };
  }

  /** Edit a returned request and restart from `created` (Section 21.11 "Step 1 return"). History is preserved. */
  async resubmit(run_id, request, actor) {
    const run = this.mustRun(run_id);
    if (run.status !== 'returned') throw new OrchestratorError('ILLEGAL_STATE', `Run is ${run.status}; only a returned run can be edited and resubmitted.`, 409);
    if (actor.username !== run.created_by && actor.role !== 'run_owner') throw new OrchestratorError('FORBIDDEN', 'Only the submitter or the run owner can edit this request.', 403);
    this.store.tx(() => {
      assertTransition('returned', 'created');
      const before = Object.keys(run.request ?? {});
      this.store.updateRun(run_id, { status: 'created', request_json: JSON.stringify(request), current_step: 1 });
      this.audit.entry({ run_id, step: 1, agent: 'platform', timestamp: utcNow(this.clock()), asked_by: actor.username,
        retrieved: { request_fields_before: before, request_fields_after: Object.keys(request ?? {}) },
        answer_summary: 'Request edited after Step 1 return; run restarted from created.', next_action: 'execute step 1' });
    });
    return this.executeStep(run_id, 1, { actor });
  }

  /** Manual retry of a failed run (Section 21.11) - resumes without restarting accepted work. */
  async retryFailed(run_id, actor) {
    const run = this.mustRun(run_id);
    if (run.status !== 'failed') throw new OrchestratorError('ILLEGAL_STATE', `Run is ${run.status}; only a failed run can be retried.`, 409);
    this.store.tx(() => {
      assertTransition('failed', 'running');
      this.store.updateRun(run_id, { status: 'running' });
      this.audit.entry({ run_id, step: run.current_step, agent: 'platform', timestamp: utcNow(this.clock()), asked_by: actor.username,
        answer_summary: 'Manual retry of failed step requested.', next_action: `execute step ${run.current_step}` });
    });
    return this.executeStep(run_id, run.current_step, { actor });
  }

  /** Advance the run by exactly one step (browser "next step"). Idempotent. */
  async advance(run_id, actor) {
    const run = this.mustRun(run_id);
    return this.executeStep(run_id, run.status === 'created' ? 1 : run.current_step, { actor });
  }

  mustRun(run_id) {
    const run = this.store.getRun(run_id);
    if (!run) throw new OrchestratorError('RUN_NOT_FOUND', 'Run not found.', 404);
    return run;
  }

  accepted(run_id, step) {
    const r = this.store.getCurrentResult(run_id, step);
    // 'escalated' = the step finished its work but raised a blocking escalation (E5/E6) for Step 9; its output is
    // still the current accepted output for downstream context (Section 6.3: escalations are carried forward).
    return r && ['passed', 'completed', 'escalated'].includes(r.status) ? r : null;
  }

  /**
   * Business revision (Section 6.3 / 17.3): separate from the technical attempt counter. The posting revision for
   * Steps 3 and 4 = 1 + number of Step 4 'revise' verdicts so far (Member 2, 3<->4 loop). Other steps stay at 1.
   */
  revisionFor(run_id, step) {
    if (step !== 3 && step !== 4) return 1;
    return 1 + this.store.listStepResults(run_id, 4).filter((r) => r.status === 'revise').length;
  }

  // ---------------------------------------------------------------- one step
  async executeStep(run_id, step, { actor }) {
    const run = this.mustRun(run_id);
    const def = this.steps.get(step);
    if (!def) throw new OrchestratorError('STEP_NOT_IMPLEMENTED', `Step ${step} (${STEPS[step]?.name ?? 'unknown'}) is not implemented in this build.`, 409);

    // Idempotency: a duplicate request recognizes persisted state instead of creating a second logical execution.
    if (this.store.isLocked(run_id, step)) throw new OrchestratorError('STEP_BUSY', `Step ${step} is already executing for this run.`, 409);
    const cur = this.store.getCurrentResult(run_id, step);
    if (cur && ['passed', 'completed'].includes(cur.status) && run.current_step !== step) return { run, result: cur, replayed: true };
    if (run.status === 'returned' && step === 1 && cur?.status === 'returned') return { run, result: cur, replayed: true };
    if (!['created', 'running'].includes(run.status)) {
      if (cur) return { run, result: cur, replayed: true };
      throw new OrchestratorError('ILLEGAL_STATE', `Run is ${run.status}; step ${step} cannot execute.`, 409);
    }
    if (step !== run.current_step) throw new OrchestratorError('WRONG_STEP', `Run is at step ${run.current_step}, not step ${step}.`, 409);

    if (!this.store.acquireLock(run_id, step)) throw new OrchestratorError('STEP_BUSY', `Step ${step} is already executing for this run.`, 409);
    try {
      if (run.status === 'created') this.store.tx(() => { assertTransition('created', 'running'); this.store.updateRun(run_id, { status: 'running' }); });
      return await this.runAttempts(run_id, step, def, actor);
    } finally {
      this.store.releaseLock(run_id, step);
    }
  }

  async runAttempts(run_id, step, def, actor) {
    let validationErrors = null;
    let lastFailure = null;
    for (let tries = 0; tries <= AUTO_RETRY_LIMIT; tries++) {
      const run = this.store.getRun(run_id);
      const attempt = this.store.nextAttempt(run_id, step);
      const started_at = utcNow(this.clock());
      const usage = { input_tokens: 0, output_tokens: 0, model: null, calls: 0 };
      const revision = this.revisionFor(run_id, step);
      const ctx = this.buildCtx(run, step, attempt, def, usage, validationErrors, revision);
      try {
        const res = await def.run(ctx);
        const errs = def.validateOutput(res?.output);
        if (errs.length) throw new SchemaError(errs);
        return this.commitSuccess({ run, step, attempt, revision, def, res, usage, started_at, actor });
      } catch (err) {
        if (err instanceof KillError) return this.commitKill({ run, step, attempt, revision, def, err, usage, started_at, actor });
        const retryable = err instanceof SchemaError || (err instanceof ProviderError && err.retryable);
        if (err instanceof ProviderError && err.usage) { usage.input_tokens += err.usage.input_tokens ?? 0; usage.output_tokens += err.usage.output_tokens ?? 0; }
        const code = err.code ?? (err instanceof SchemaError ? 'SCHEMA_INVALID' : 'INTERNAL_ERROR');
        this.commitFailedAttempt({ run, step, attempt, revision, def, code, message: String(err.message), validation: err.errors ?? null, usage, started_at, actor });
        lastFailure = { code, message: err.message };
        if (!retryable || tries === AUTO_RETRY_LIMIT) break;
        validationErrors = err instanceof SchemaError ? err.errors : [String(err.message)];
      }
    }
    // Retries exhausted (or non-retryable): status=failed, manual retry available (Section 21.11).
    this.store.tx(() => {
      assertTransition('running', 'failed');
      this.store.updateRun(run_id, { status: 'failed' });
      this.audit.entry({ run_id, step, agent: def.agent, instruction_version: def.instructionKb, timestamp: utcNow(this.clock()), asked_by: actor.username,
        answer_summary: `Step failed after retries: ${lastFailure.code}`, next_action: 'manual retry available' });
    });
    const err = new OrchestratorError('STEP_FAILED', `Step ${step} failed (${lastFailure.code}). It can be retried from the run tracker.`, 502);
    err.run = this.store.getRun(run_id);
    throw err;
  }

  buildCtx(run, step, attempt, def, usage, validationErrors, revision = 1) {
    const orch = this;
    const cap = this.config.tokenCap;
    return {
      run, step, attempt, revision,
      request: run.request,
      now: this.clock(),
      kb: { get: (id) => this.kb.get(id), has: (id) => this.kb.has(id) },
      validationErrors,
      webSearchAllowed: STEPS[step].web_search === true,
      upstream: (s) => { const r = orch.accepted(run.run_id, s); return r ? structuredClone(r.output) : null; },
      // Read-only views added for Member 2 (Steps 2-5). Steps still never write persistence directly.
      latestResult: (s) => { const r = orch.store.getLatestResult(run.run_id, s); return r ? structuredClone({ status: r.status, attempt: r.attempt, revision: r.revision, output: r.output }) : null; },
      registeredSources: () => orch.store.listSources(run.run_id).map((s) => ({ source_id: s.source_id, url: s.url, domain: s.domain, used_by_step: s.used_by_step })),
      calculations: () => structuredClone(orch.store.currentCalculations(run.run_id)),
      openFlags: () => orch.store.listFlags(run.run_id).filter((f) => f.status === 'open').map((f) => ({ flag_id: f.flag_id, code: f.code })),
      kill: (id, reason, evidence) => { throw new KillError(id, reason, evidence); },
      async callModel(partial) {
        // K4 pre-call guard (14A.6): total committed + in-attempt usage against the per-run cap.
        const spent = orch.store.getRun(run.run_id).token_total + usage.input_tokens + usage.output_tokens;
        if (spent >= cap) throw new KillError('K4', `Token cap reached before call (${spent} >= ${cap}).`, { spent, cap });
        const envelope = buildRequestEnvelope({
          run_id: run.run_id, step, attempt, revision, request: run.request,
          inputs: {}, kb_refs: def.kbRefs, open_flags: this.openFlags(), open_escalations: [], instruction_version: def.instructionKb, ...partial,
        });
        const envErrs = validateRequestEnvelope(envelope);
        if (envErrs.length) throw new Error(`Internal: invalid request envelope: ${envErrs.join('; ')}`);
        const out = await orch.providers.current().call(envelope);
        usage.input_tokens += out.usage.input_tokens;
        usage.output_tokens += out.usage.output_tokens;
        usage.model = out.usage.model;
        usage.calls++;
        let response = out.response;
        if (typeof response === 'string') {
          try { response = JSON.parse(response); } catch { throw new SchemaError(['model response was not valid JSON']); }
        }
        const errs = validateResponseEnvelope(response);
        if (errs.length) throw new SchemaError(errs);
        return response;
      },
    };
  }

  // ---------------------------------------------------------------- commits (all inside one transaction)
  usageCommit(run_id, usage) {
    const tokens = usage.input_tokens + usage.output_tokens;
    if (!tokens && !usage.model) return { priced: true };
    const { cost, priced } = costFor(usage.model, usage);
    this.store.addUsage(run_id, tokens, cost);
    return { priced };
  }

  commitSuccess({ run, step, attempt, revision = 1, def, res, usage, started_at, actor }) {
    const run_id = run.run_id;
    // K2: an agent may never clear a flag; only an authorized human mechanism can.
    if (Array.isArray(res.flags_cleared) && res.flags_cleared.length) {
      return this.commitKill({ run, step, attempt, revision, def, usage, started_at, actor,
        err: new KillError('K2', 'Agent output attempted to clear/override an open flag without authorization.', { attempted: res.flags_cleared }) });
    }
    return this.store.tx(() => {
      const raised = raiseFlags(this.store, run_id, step, res.flags_raised ?? []);
      const srcs = commitSources(this.store, run_id, step, res.sources ?? []);
      const calcs = commitCalculations(this.store, run_id, res.calculations ?? []);

      // K1: automated trace check after each step (Section 11.3 / 12.1).
      const fails = traceCheck(res.output, buildTraceRegistry(this.store, run_id, this.kb, REQUEST_FIELD_NAMES));
      if (fails.length) throw new KillError('K1', 'Untraceable number in step output.', { failures: fails });

      const stepStatus = res.stepStatus ?? res.output.status ?? 'passed';
      this.store.insertStepResult({ run_id, step, attempt, revision, status: stepStatus, output: res.output,
        input_tokens: usage.input_tokens, output_tokens: usage.output_tokens, model_id: usage.model, started_at, finished_at: utcNow(this.clock()) });
      this.store.setCurrent(run_id, step, attempt, revision);
      const { priced } = this.usageCommit(run_id, usage);

      let runStatus; let current_step = step;
      if (stepStatus === 'returned') runStatus = 'returned';
      else if (step >= STEP_MAX) runStatus = 'completed';
      else if (stepStatus === 'revise' && RERUN_ON_CHANGE[step]?.on_revise?.length) {
        // Step 4 revise -> back to Step 3 with the next posting revision (Section 6.3, 21.10 on_revise).
        runStatus = 'running'; current_step = RERUN_ON_CHANGE[step].on_revise[0];
      } else { runStatus = 'running'; current_step = step + 1; }
      assertTransition('running', runStatus);
      this.store.updateRun(run_id, { status: runStatus, current_step });

      this.audit.entry({
        run_id, step, agent: def.agent, instruction_version: def.instructionKb, timestamp: utcNow(this.clock()), asked_by: actor.username,
        retrieved: { kb_files_read: def.kbRefs, request_snapshot: run.request, attempt, revision, sources_registered: srcs.registered, sources_dropped: srcs.dropped, calculations: calcs, pricing: priced ? 'configured' : 'PRICING_UNVERIFIED', ...(res.retrieved ?? {}) },
        answer_summary: res.summary ?? `Step ${step} ${stepStatus}.`,
        flags_raised: raised.map((f) => f.code),
        next_action: runStatus === 'returned' ? 'return to requester for correction' : runStatus === 'running' ? `await step ${current_step}` : runStatus,
      });
      return { run: this.store.getRun(run_id), result: this.store.getCurrentResult(run_id, step), replayed: false };
    });
  }

  commitKill({ run, step, attempt, revision = 1, def, err, usage, started_at, actor }) {
    const run_id = run.run_id;
    return this.store.tx(() => {
      this.store.insertStepResult({ run_id, step, attempt, revision, status: 'killed', output: { kill: err.kill_id, reason: err.message, evidence: err.evidence ?? null },
        input_tokens: usage.input_tokens, output_tokens: usage.output_tokens, model_id: usage.model, started_at, finished_at: utcNow(this.clock()) });
      this.store.setCurrent(run_id, step, attempt, revision);
      this.usageCommit(run_id, usage);
      const raised = raiseFlags(this.store, run_id, step, [{ code: err.kill_id, message: err.message }]);
      assertTransition('running', 'killed');
      this.store.updateRun(run_id, { status: 'killed', kill_reason: `${err.kill_id}: ${err.message}` });
      this.audit.entry({ run_id, step, agent: def.agent, instruction_version: def.instructionKb, timestamp: utcNow(this.clock()), asked_by: actor.username,
        retrieved: { kill: err.kill_id, evidence: err.evidence ?? null, attempt }, answer_summary: `Run stopped: ${err.kill_id}.`, flags_raised: raised.map((f) => f.code),
        next_action: err.kill_id === 'K3' ? 'stop for human review; no candidate-related processing' : 'stop; recovery requires authorized restart' });
      return { run: this.store.getRun(run_id), result: this.store.getCurrentResult(run_id, step), replayed: false };
    });
  }

  commitFailedAttempt({ run, step, attempt, revision = 1, def, code, message, validation, usage, started_at, actor }) {
    this.store.tx(() => {
      this.store.insertStepResult({ run_id: run.run_id, step, attempt, revision, status: 'failed', output: { error_code: code, message, validation },
        input_tokens: usage.input_tokens, output_tokens: usage.output_tokens, model_id: usage.model, started_at, finished_at: utcNow(this.clock()) });
      this.usageCommit(run.run_id, usage); // billable usage counts even when parsing/validation fails (14A.6)
      this.audit.entry({ run_id: run.run_id, step, agent: def.agent, instruction_version: def.instructionKb, timestamp: utcNow(this.clock()), asked_by: actor.username,
        retrieved: { attempt, technical_failure: code }, answer_summary: `Attempt ${attempt} failed: ${code}`, next_action: 'automatic retry if attempts remain' });
    });
  }
}
