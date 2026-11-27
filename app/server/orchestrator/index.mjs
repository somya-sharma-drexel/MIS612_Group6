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
import { createRedactor } from '../logging/redact.mjs';
import { affectedStepsAfterHumanChange, normalizeChange, validateFinalSignoff, validateHumanDecision } from '../steps/step9/index.mjs';
import { validateRequest } from '../steps/step1/validate.mjs';
import { verifyPackageOutput } from '../steps/step10/index.mjs';

const K3_REVIEW_ROLES = ['compliance_reviewer', 'run_owner'];
const human = (s) => String(s ?? '').replaceAll('_', ' ');
// Plain-language words for a step's outcome (used by the event log; never includes free text).
const STEP_WORDS = { passed: 'passed', returned: 'returned the request for correction', escalated: 'finished and raised an escalation', revise: 'asked for a revision', sent_back: 'sent an earlier step back', completed: 'completed' };
const safeParse = (s) => { try { return JSON.parse(s); } catch { return s; } };

function criticRerunSteps(target) {
  const rule = RERUN_ON_CHANGE[target];
  const dependents = rule.always ?? rule.if_approved_posting_changes ?? rule.after_approval;
  const steps = new Set([target, ...dependents, 8, 9]);
  // A revised posting may change the skills consumed independently by Step 6.
  if (steps.has(3)) for (const step of RERUN_ON_CHANGE[3].if_approved_posting_changes) steps.add(step);
  return steps;
}

export const AUTO_RETRY_LIMIT = 2; // Section 21.11: up to 2 automatic retries

export class Orchestrator {
  constructor({ store, kb, providers, audit, logger, events, config, clock = () => new Date() }) {
    Object.assign(this, { store, kb, providers, audit, logger, config, clock, events: events ?? { say() {} } });
    // Provider keys (configured or pasted) and key-shaped strings never reach a stored model-output excerpt.
    this.keyRedactor = createRedactor(() => [config?.envKeys?.anthropic, config?.envKeys?.openai, ...Object.values(providers?.memory?.keys ?? {})].filter((k) => typeof k === 'string' && k.length >= 8));
    this.steps = new Map();
    this.store.setRouting({
      ...Object.fromEntries(Object.entries(ESCALATIONS).map(([code, rule]) => [code, rule.decision_roles])),
      K3: K3_REVIEW_ROLES,
    });
  }

  registerStep(def) {
    if (!STEPS[def.step]) throw new Error(`Unknown step ${def.step}`);
    if (this.steps.has(def.step)) throw new Error(`Step ${def.step} already registered`);
    this.steps.set(def.step, def);
  }
  hasStep(n) { return this.steps.has(n); }

  /** One plain-language sentence for the event log: names, ids, numbers and status words only - never secrets or free text. */
  say(message) { this.events.say(message); }
  stepLabel(step) { return `Step ${step} ${STEPS[step]?.name ?? ''}`.trim(); }
  providerLabel() {
    const name = this.providers.current().name;
    const model = this.providers.publicView().providers.find((p) => p.name === name)?.model;
    return model ? `${name} (${model})` : name;
  }

  /** Step 9 has no model call. Only the assigned, authenticated business role can decide. */
  decideHuman(run_id, actor, { escalation_id, decision, reason, new_value = null }) {
    const run=this.mustRun(run_id);
    if(run.status!=='awaiting_human') throw new OrchestratorError('ILLEGAL_STATE','Human decisions require awaiting_human.',409);
    const flag=this.store.listFlags(run_id).find(f=>f.status==='open' && (f.flag_id===escalation_id || f.code===escalation_id));
    if(!flag) throw new OrchestratorError('FLAG_NOT_OPEN','Escalation is not open.',409);
    escalation_id = flag.flag_id; // Internal episode key, including repeated instances of the same E code.
    if (this.store.listDecisions(run_id).some(d => d.decision === 'reject')) {
      throw new OrchestratorError('DECISION_REJECTED', 'The plan was rejected and is closed to further decisions.', 409);
    }
    const errors=validateHumanDecision({actor,flag,decision,reason,new_value});
    if(errors.length) throw new OrchestratorError('HUMAN_DECISION_INVALID',errors.join('; '),403);
    if(decision==='change'){
      if(!['E1','E2','E7'].includes(flag.code)) throw new OrchestratorError('CHANGE_NOT_ALLOWED','Only pay/budget or start-date escalations support governed changes.',409);
      new_value = normalizeChange(flag.code, new_value);
      if (new_value === null) {
        throw new OrchestratorError('BAD_CHANGE_VALUE', flag.code === 'E7'
          ? 'Enter a valid YYYY-MM-DD date.' : 'Enter a positive annual minimum and maximum with min ≤ max.', 400);
      }
    }
    // Decisions are append-only history. A role may revise its own decision while the escalation is open;
    // the latest decision per assigned role is the effective one, so two reviewers who disagree can still converge.
    const sameValue = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    const parsed = d => (typeof d.new_value === 'string' ? JSON.parse(d.new_value) : null);
    const prior=this.store.listDecisions(run_id).filter(d=>d.escalation_id===escalation_id);
    const mine=[...prior].reverse().find(d=>d.role===actor.role);
    if(mine && mine.decision===decision && sameValue(parsed(mine), decision==='change' ? normalizeChange(flag.code, new_value) : null)) {
      throw new OrchestratorError('DECISION_ALREADY_RECORDED','This role already recorded this exact decision.',409);
    }
    return this.store.tx(()=>{
      const timestamp=utcNow(this.clock());
      this.store.addDecision(run_id,{escalation_id,decision,reason,new_value,decided_by:actor.username,role:actor.role,timestamp});
      const all=this.store.listDecisions(run_id).filter(d=>d.escalation_id===escalation_id);
      const roles = ESCALATIONS[flag.code].decision_roles;
      const latest=new Map(); for(const d of all) latest.set(d.role,d);
      const unanimous=roles.every(r=>{const d=latest.get(r);
        return d && d.decision===decision && (decision!=='change' || sameValue(parsed(d), new_value));});
      const disagree = decision !== 'reject' && roles.length > 1 && roles.every(r => latest.get(r)) && !unanimous;
      let next = decision === 'reject' ? 'Request rejected; final sign-off blocked'
        : disagree ? 'Assigned reviewers disagree; either may revise their decision until they agree'
        : 'Other assigned human approvals / Run Owner sign-off';
      if(unanimous && decision!=='reject'){
        if (decision === 'approve') this.store.clearFlag(run_id, escalation_id, { cleared_by: actor.username, reason });
        if(decision==='change'){
          const updated={...run.request};
          const field=flag.code==='E7'?'requested_start_date':'pay_range';
          if(field==='requested_start_date') updated.requested_start_date=new_value;
          else Object.assign(updated,{budget_min:new_value.budget_min,budget_max:new_value.budget_max});
          this.store.addHumanEdit(run_id,{section:field,words_before:0,words_after:0,edited_by:actor.username,timestamp});
          // A budget request edit changes C4, so conservatively rerun Step 2 and every dependent
          // successor. Changing only the requested start date reruns 7 and 8 (Core 21.10).
          const target = field === 'requested_start_date' ? 7 : 2;
          const affected = field === 'requested_start_date'
            ? affectedStepsAfterHumanChange(field) : criticRerunSteps(target);
          for (const step of [...affected, 9]) this.store.clearCurrent(run_id, step);
          assertTransition('awaiting_human','running');
          this.store.updateRun(run_id,{request_json:JSON.stringify(updated),status:'running',current_step:target});
          next=`Authorized ${field} change: rerun Step ${target} onward`;
        } else if(flag.code==='E8'){
          // Third send-back requires Run Owner authorization before another correction cycle.
          const latest=[...this.store.listStepResults(run_id,8)].reverse().find(x=>x.status==='sent_back');
          if(latest){
            const target=latest.output.step;
            for (const step of criticRerunSteps(target)) this.store.clearCurrent(run_id, step);
            assertTransition('awaiting_human','running');
            this.store.updateRun(run_id,{status:'running',current_step:target});
            next=`Run Owner approved critic correction; rerun Step ${target}`;
          }
        }
      }
      this.audit.entry({run_id,step:9,agent:'Human checkpoint',timestamp,asked_by:actor.username,
        answer_summary:`${actor.role} ${decision} on ${flag.code}; ${reason}`,next_action:next});
      this.say(`${human(actor.role)} (${actor.username}) recorded "${decision}" on ${flag.code} for ${run_id}.`);
      if (decision === 'reject') this.say(`${run_id} was rejected; final sign-off is blocked.`);
      else if (unanimous) this.say(`All assigned roles agreed on ${flag.code} for ${run_id}${decision === 'approve' ? '; the flag was cleared' : '; the authorized change was applied and the affected steps will rerun'}.`);
      else if (disagree) this.say(`The assigned roles disagree on ${flag.code} for ${run_id}; either may revise their decision.`);
      return {run:this.store.getRun(run_id),decisions:this.store.listDecisions(run_id)};
    });
  }

  /** Step 9 final sign-off is human-only, not a mock/AI agent. */
  signOffHuman(run_id, actor, reason){
    const run=this.mustRun(run_id);
    if(run.status!=='awaiting_human') throw new OrchestratorError('ILLEGAL_STATE','Run is not awaiting human decisions.',409);
    const flags = this.store.listFlags(run_id);
    const decisions = this.store.listDecisions(run_id);
    const problem = validateFinalSignoff({ actor, reason, openFlags: flags, decisions });
    if (problem) {
      const messages = {
        FORBIDDEN: 'Only the Run Owner can sign off.',
        REASON_REQUIRED: 'Sign-off reason is required.',
        OPEN_ESCALATIONS: 'All governed escalations must be decided before sign-off.',
        REJECTED: 'A rejected plan cannot be signed off.',
      };
      const status = { FORBIDDEN: 403, REASON_REQUIRED: 400 };
      throw new OrchestratorError(problem, messages[problem], status[problem] ?? 409);
    }
    if(this.store.getCurrentResult(run_id,8)?.output?.verdict!=='approve') throw new OrchestratorError('CRITIC_NOT_APPROVED','Critic must approve the revised plan before sign-off.',409);
    if(this.store.getCurrentResult(run_id,9)) throw new OrchestratorError('ALREADY_SIGNED','Human checkpoint already signed.',409);
    return this.store.tx(()=>{
      const when=utcNow(this.clock());
      const outputDecisions=decisions.map(({escalation_id,decision,new_value,decided_by,role,reason,timestamp})=>({escalation_id:flags.find(f => f.flag_id === escalation_id)?.code ?? escalation_id,decision,new_value:typeof new_value==='string'?JSON.parse(new_value):null,decided_by,role,reason,timestamp}));
      this.store.addDecision(run_id,{escalation_id:'FINAL_SIGNOFF',decision:'approve',reason,decided_by:actor.username,role:actor.role,timestamp:when});
      const output={decisions:[...outputDecisions,{escalation_id:'FINAL_SIGNOFF',decision:'approve',new_value:null,decided_by:actor.username,role:actor.role,reason,timestamp:when}]};
      const attempt=this.store.nextAttempt(run_id,9);
      this.store.insertStepResult({run_id,step:9,attempt,revision:1,status:'passed',output,input_tokens:0,output_tokens:0,model_id:null,started_at:when,finished_at:when});
      this.store.setCurrent(run_id,9,attempt,1);
      assertTransition('awaiting_human','running');this.store.updateRun(run_id,{status:'running',current_step:10});
      this.audit.entry({run_id,step:9,agent:'Human checkpoint',timestamp:when,asked_by:actor.username,
        answer_summary:`Final Run Owner sign-off: ${reason}`,next_action:'Step 10, Member 1 final assembly'});
      this.say(`Final sign-off recorded by ${actor.username} (${human(actor.role)}) for ${run_id}; the run is ready for Step 10.`);
      return {run:this.store.getRun(run_id),result:this.store.getCurrentResult(run_id,9)};
    });
  }

  /** K3 confirmation keeps the run stopped. Dismissal is confined to the stopped step. */
  reviewCandidateStop(run_id, actor, { decision, reason }) {
    if (!K3_REVIEW_ROLES.includes(actor.role)) {
      throw new OrchestratorError('FORBIDDEN', 'Only Compliance Reviewer or Run Owner may review this stop.', 403);
    }
    if (!['dismiss', 'confirm'].includes(decision) || typeof reason !== 'string' || !reason.trim()) {
      throw new OrchestratorError('BAD_K3_REVIEW', 'Choose dismiss or confirm and enter a reason.', 400);
    }
    return this.store.tx(() => {
      const run = this.mustRun(run_id);
      const step = run.current_step;
      const flag = this.store.listFlags(run_id).find(f => f.status === 'open' && f.code === 'K3' && f.raised_by_step === step);
      if (run.status !== 'killed' || !run.kill_reason?.startsWith('K3:') || !flag) {
        throw new OrchestratorError('ILLEGAL_STATE', 'No K3 stop awaits review.', 409);
      }
      const timestamp = utcNow(this.clock());
      this.store.clearFlag(run_id, flag.flag_id, { cleared_by: actor.username, reason });
      this.audit.entry({ run_id, step: 9, agent: 'Human checkpoint', timestamp, asked_by: actor.username,
        answer_summary: `K3 review: ${decision}; ${reason}`, flags_cleared: ['K3'],
        next_action: decision === 'confirm' ? 'Run remains stopped' : `Resume from Step ${step}` });
      this.say(`K3 review on ${run_id}: ${decision} by ${actor.username} (${human(actor.role)}).`);
      if (decision === 'confirm') {
        this.store.updateRun(run_id, { kill_reason: 'K3: Candidate scope stop confirmed by an authorized reviewer.' });
        return this.store.getRun(run_id);
      }
      assertTransition('killed', 'running');
      this.store.clearCurrent(run_id, step);
      const resumed = this.store.updateRun(run_id, { status: 'running', kill_reason: null });
      if (step !== 1) return resumed;

      // The Step 1 stop happens before a model call. Complete its deterministic validation
      // without sending previously flagged intake text to the provider.
      const { status, missing_fields, flags, validated_request } =
        validateRequest(run.request, this.kb.get('KB-REQ-v1'), this.clock());
      const output = { status, missing_fields, flags, validated_request };
      return this.commitSuccess({
        run: resumed, step, attempt: this.store.nextAttempt(run_id, step),
        def: this.steps.get(step), actor, started_at: timestamp, usage: { input_tokens: 0, output_tokens: 0, model: null },
        res: { output, flags_raised: status === 'passed' ? flags.filter(f => f.code === 'START_DATE_SOON') : [],
          summary: 'Intake validated in code after authorized K3 dismissal.' },
      }).run;
    });
  }

  // ---------------------------------------------------------------- recovery (Section 14A.6, Member 1 final block)
  effectiveCap(run_id) { return this.store.effectiveCap(run_id, this.config.tokenCap); }

  /** Persisted decisions with the governed E-code in `escalation_id` (the store keeps the internal F# episode key). */
  decisionsWithCodes(run_id) {
    const flags = this.store.listFlags(run_id);
    return this.store.listDecisions(run_id).map(({ run_id: _run, ...d }) => ({
      ...d,
      flag_id: d.escalation_id,
      escalation_id: flags.find((f) => f.flag_id === d.escalation_id)?.code ?? d.escalation_id,
      new_value: typeof d.new_value === 'string' ? safeParse(d.new_value) : d.new_value ?? null,
    }));
  }

  /** The request as downstream steps see it: Step 1's validated request plus any authorized Step 9 edits. */
  effectiveRequest(run) {
    const intake = this.accepted(run.run_id, 1)?.output;
    const base = intake?.validated_request ? { ...intake.validated_request } : { ...run.request };
    const edited = new Set(this.store.listHumanEdits(run.run_id).map((e) => e.section));
    if (edited.has('requested_start_date')) base.requested_start_date = run.request.requested_start_date;
    if (edited.has('pay_range')) { base.budget_min = run.request.budget_min; base.budget_max = run.request.budget_max; }
    return base;
  }

  /** Everything Step 10 (and package verification) may read: accepted outputs, registers, decisions, usage. */
  packageData(run_id) {
    const run = this.store.getRun(run_id);
    const steps = {};
    for (let s = 1; s <= 9; s++) steps[s] = this.accepted(run_id, s)?.output ?? null;
    const calcRecords = this.store.currentCalculations(run_id);
    const kbInfo = {};
    for (const id of run.prompt_versions?.kb ?? []) {
      if (!this.kb.has(id)) continue;
      const c = this.kb.get(id).content;
      kbInfo[id] = c?.status ?? c?.approval_status ?? c?.planning?.approval_status ?? null;
    }
    const occupations = this.kb.has('KB-SYN-v1') ? this.kb.get('KB-SYN-v1').content.occupations : [];
    return {
      run: { run_id: run.run_id, created_at: run.created_at, created_by: run.created_by, test_case_id: run.test_case_id, prompt_versions: run.prompt_versions },
      request: this.effectiveRequest(run), steps,
      calcs: Object.fromEntries(calcRecords.map((c) => [c.calc_id, c.result])),
      calcRecords: calcRecords.map(({ seq, run_id: _r, ...c }) => c),
      flags: this.store.listFlags(run_id).map(({ run_id: _r, ...f }) => f),
      decisions: this.decisionsWithCodes(run_id),
      humanEdits: this.store.listHumanEdits(run_id).map(({ run_id: _r, ...e }) => e),
      usage: this.usageLedger(run_id),
      sources: this.store.listSources(run_id).map(({ run_id: _r, passed_tests_json, ...s }) => s),
      kbInfo, socTitle: occupations.find((o) => o.soc === steps[2]?.soc_code)?.title ?? null,
      logEntryCount: this.store.listLogs(run_id).length, appVersion: this.config.appVersion, contractVersion: CONTRACT_VERSION,
    };
  }

  /** Integrity check of a stored Step 10 package against the stored data it was rendered from. */
  verifyPackage(run_id) {
    const result = this.store.getCurrentResult(run_id, 10);
    if (!result || !['completed', 'passed'].includes(result.status)) return null;
    const errors = verifyPackageOutput(result.output, this.packageData(run_id));
    return { verified: errors.length === 0, errors };
  }

  /** Token/cost ledger from persisted step usage; `sum_matches_total` is the Section 17.3 reconciliation. */
  usageLedger(run_id) {
    const run = this.store.getRun(run_id);
    const rows = this.store.listStepResults(run_id);
    const sum = rows.reduce((s, r) => s + r.input_tokens + r.output_tokens, 0);
    return {
      token_total: run.token_total, cost_usd: run.cost_usd, token_cap: this.effectiveCap(run_id), sum_matches_total: sum === run.token_total,
      per_attempt: rows.map((r) => ({ step: r.step, attempt: r.attempt, revision: r.revision, status: r.status, input_tokens: r.input_tokens, output_tokens: r.output_tokens, model_id: r.model_id })),
    };
  }

  /** A finished step is retained when it pushes the run to the cap; the run then stops (K4) before the next call. */
  enforceCapAfterStep(out, step, def, actor) {
    if (out.replayed) return out;
    const run = this.store.getRun(out.run.run_id);
    const cap = this.effectiveCap(run.run_id);
    if (run.status !== 'running' || run.token_total < cap) return out;
    return this.store.tx(() => {
      const reason = `Token cap reached after Step ${step} (${run.token_total} >= ${cap}). The finished Step ${step} output was kept; the Run Owner may continue with a higher cap.`;
      raiseFlags(this.store, run.run_id, step, [{ code: 'K4', message: reason }]);
      assertTransition('running', 'killed');
      this.store.updateRun(run.run_id, { status: 'killed', kill_reason: `K4: ${reason}` });
      this.audit.entry({ run_id: run.run_id, step, agent: def.agent, instruction_version: def.instructionKb, timestamp: utcNow(this.clock()), asked_by: actor.username,
        retrieved: { kill: 'K4', usage: run.token_total, cap, kept_step: step }, answer_summary: 'Run stopped: K4 (valid finished step retained).', flags_raised: ['K4'],
        next_action: 'stop; Run Owner may continue with a higher per-run cap' });
      this.say(`Run ${run.run_id} stopped: the token cap was reached after ${this.stepLabel(step)} (K4); the finished step was kept.`);
      return { ...out, run: this.store.getRun(run.run_id) };
    });
  }

  requireRunOwner(actor, what) {
    if (actor?.role !== 'run_owner') throw new OrchestratorError('FORBIDDEN', `Only the Run Owner can ${what}.`, 403);
  }
  requireReasonText(reason) {
    if (typeof reason !== 'string' || !reason.trim()) throw new OrchestratorError('REASON_REQUIRED', 'A reason is required and is logged.', 400);
    return reason.trim();
  }

  /**
   * K1 recovery: after the underlying defect is fixed, only the Run Owner may restart from an allowed step (the stopped
   * step or any earlier one) with a reason. Earlier accepted results are reused; later results are superseded (history stays).
   */
  restartAfterKill(run_id, actor, { from_step, reason } = {}) {
    this.requireRunOwner(actor, 'restart a stopped run');
    const why = this.requireReasonText(reason);
    return this.store.tx(() => {
      const run = this.mustRun(run_id);
      if (run.status !== 'killed' || !run.kill_reason) throw new OrchestratorError('ILLEGAL_STATE', 'Only a stopped run can be restarted.', 409);
      const kill = run.kill_reason.slice(0, 2);
      if (kill === 'K2') throw new OrchestratorError('K2_TERMINAL', 'A K2 stop is terminal and cannot be restarted.', 409);
      if (kill !== 'K1') throw new OrchestratorError('WRONG_RECOVERY', `A ${kill} stop is recovered through its own review or continuation, not a restart.`, 409);
      if (!Number.isInteger(from_step) || from_step < 1 || from_step > run.current_step) {
        throw new OrchestratorError('BAD_RESTART_STEP', `Choose a whole step from 1 to ${run.current_step} (the stopped step or an earlier one).`, 400);
      }
      const timestamp = utcNow(this.clock());
      const cleared = [];
      for (const flag of this.store.listFlags(run_id).filter((f) => f.status === 'open' && f.code === 'K1')) {
        this.store.clearFlag(run_id, flag.flag_id, { cleared_by: actor.username, reason: why });
        cleared.push(flag.code);
      }
      for (let s = from_step; s <= STEP_MAX; s++) this.store.clearCurrent(run_id, s);
      assertTransition('killed', 'running');
      this.store.updateRun(run_id, { status: 'running', current_step: from_step, kill_reason: null });
      this.audit.entry({ run_id, step: from_step, agent: 'platform', timestamp, asked_by: actor.username,
        retrieved: { recovery: 'K1_RESTART', from_step, stopped_at: run.current_step }, answer_summary: `Run Owner restarted a K1-stopped run from Step ${from_step}: ${why}`,
        flags_cleared: cleared, next_action: `execute step ${from_step}` });
      this.say(`Run Owner ${actor.username} restarted ${run_id} from Step ${from_step} after a K1 stop.`);
      return this.store.getRun(run_id);
    });
  }

  /** K4 recovery: only the Run Owner may continue with a logged higher per-run cap, never above the configured maximum. */
  continueAfterCap(run_id, actor, { token_cap, reason } = {}) {
    this.requireRunOwner(actor, 'continue a run stopped for its token cap');
    const why = this.requireReasonText(reason);
    return this.store.tx(() => {
      const run = this.mustRun(run_id);
      if (run.status !== 'killed' || !run.kill_reason?.startsWith('K4:')) throw new OrchestratorError('ILLEGAL_STATE', 'Only a run stopped for its token cap can be continued.', 409);
      const current = this.effectiveCap(run_id);
      const max = this.config.tokenCapMax;
      if (!Number.isInteger(token_cap) || token_cap <= current || token_cap > max) {
        throw new OrchestratorError('CAP_OUT_OF_RANGE', `Enter a whole number above the current cap (${current}) and at most ${max}.`, 400);
      }
      const timestamp = utcNow(this.clock());
      const cleared = [];
      for (const flag of this.store.listFlags(run_id).filter((f) => f.status === 'open' && f.code === 'K4')) {
        this.store.clearFlag(run_id, flag.flag_id, { cleared_by: actor.username, reason: why });
        cleared.push(flag.code);
      }
      this.store.addCapOverride(run_id, { token_cap, set_by: actor.username, reason: why });
      assertTransition('killed', 'running');
      this.store.updateRun(run_id, { status: 'running', kill_reason: null });
      this.audit.entry({ run_id, step: run.current_step, agent: 'platform', timestamp, asked_by: actor.username,
        retrieved: { recovery: 'K4_CONTINUE', previous_cap: current, new_cap: token_cap, max, usage: run.token_total },
        answer_summary: `Run Owner continued a K4-stopped run with a per-run cap of ${token_cap}: ${why}`, flags_cleared: cleared, next_action: `execute step ${run.current_step}` });
      this.say(`Run Owner ${actor.username} continued ${run_id} with a per-run token cap of ${token_cap}.`);
      return this.store.getRun(run_id);
    });
  }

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
    this.say(`Run ${run.run_id} created by ${actor.username} (${human(actor.role)})${test_case_id ? ` from test case ${test_case_id}` : ''}.`);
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
    this.say(`Request for ${run_id} was edited and resubmitted by ${actor.username}.`);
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
    this.say(`Manual retry of ${this.stepLabel(run.current_step)} on ${run_id} was requested by ${actor.username}.`);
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
   * Steps 3 and 4 advance within the current 3↔4 review cycle. Invalidating Step 4 starts a new cycle.
   */
  revisionFor(run_id, step) {
    if (step !== 3 && step !== 4) return 1;
    const review = this.store.getCurrentResult(run_id, 4);
    return review?.status === 'revise' ? review.revision + 1 : 1;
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

    // Optional deterministic precondition owned by the step (Step 10: signed off, not rejected, nothing open).
    const refusal = def.precheck?.({
      run, accepted: (s) => this.accepted(run_id, s), flags: this.store.listFlags(run_id), decisions: this.store.listDecisions(run_id),
    });
    if (refusal) throw new OrchestratorError(refusal.code, refusal.message, 409);

    if (!this.store.acquireLock(run_id, step)) throw new OrchestratorError('STEP_BUSY', `Step ${step} is already executing for this run.`, 409);
    try {
      if (run.status === 'created') this.store.tx(() => { assertTransition('created', 'running'); this.store.updateRun(run_id, { status: 'running' }); });
      const out = await this.runAttempts(run_id, step, def, actor);
      return this.enforceCapAfterStep(out, step, def, actor);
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
      this.say(`${this.stepLabel(step)} started on ${run_id} (attempt ${attempt}${revision > 1 ? `, revision ${revision}` : ''}) using ${this.providerLabel()}.`);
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
        this.commitFailedAttempt({ run, step, attempt, revision, def, code, message: String(err.message), validation: err.errors ?? null, usage, started_at, actor,
          excerpt: err instanceof SchemaError ? this.modelOutputExcerpt(usage.lastModelOutput) : undefined });
        lastFailure = { code, message: err.message };
        if (!retryable || tries === AUTO_RETRY_LIMIT) break;
        this.say(`Retrying ${this.stepLabel(step)} on ${run_id}: attempt ${attempt + 1} of ${AUTO_RETRY_LIMIT + 1} (reason: ${code}).`);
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
    this.say(`Run ${run_id} failed at ${this.stepLabel(step)} (${lastFailure.code}); it can be retried from the run page.`);
    const err = new OrchestratorError('STEP_FAILED', `Step ${step} failed (${lastFailure.code}). It can be retried from the run tracker.`, 502);
    err.run = this.store.getRun(run_id);
    throw err;
  }

  buildCtx(run, step, attempt, def, usage, validationErrors, revision = 1) {
    const orch = this;
    const intake = this.accepted(run.run_id, 1)?.output;
    const editedFields = new Set(this.store.listHumanEdits(run.run_id).map(e => e.section));
    const validatedRequest = step > 1 && intake?.validated_request ? { ...intake.validated_request } : null;
    // Preserve immutable Step 1 history while downstream consumers see the same authorized inputs.
    if (validatedRequest && editedFields.has('requested_start_date')) {
      validatedRequest.requested_start_date = run.request.requested_start_date;
    }
    if (validatedRequest && editedFields.has('pay_range')) {
      validatedRequest.budget_min = run.request.budget_min;
      validatedRequest.budget_max = run.request.budget_max;
    }
    const critic = this.store.getLatestResult(run.run_id, 8);
    const feedback = !this.store.getCurrentResult(run.run_id, 8) && critic?.status === 'sent_back' && critic.output.step === step ? critic.output.issue : null;
    return {
      run, step, attempt, revision,
      request: validatedRequest ?? run.request,
      now: this.clock(),
      kb: { get: (id) => this.kb.get(id), has: (id) => this.kb.has(id) },
      validationErrors,
      webSearchAllowed: STEPS[step].web_search === true,
      upstream: (s) => { if (s === 1 && validatedRequest) return structuredClone({ ...intake, validated_request: validatedRequest }); const r = orch.accepted(run.run_id, s); return r ? structuredClone(r.output) : null; },
      // Read-only views added for Member 2 (Steps 2-5). Steps still never write persistence directly.
      latestResult: (s) => { const r = orch.store.getLatestResult(run.run_id, s); return r ? structuredClone({ status: r.status, attempt: r.attempt, revision: r.revision, output: r.output }) : null; },
      registeredSources: () => orch.store.listSources(run.run_id).map(({ run_id, passed_tests_json, ...source }) => source),
      calculations: () => structuredClone(orch.store.currentCalculations(run.run_id)),
      // Read-only view added for Step 10 (Member 1 final block): every persisted fact the package may use. Steps never write.
      packageData: () => structuredClone(orch.packageData(run.run_id)),
      openFlags: () => orch.store.listFlags(run.run_id).filter((f) => f.status === 'open').map(({ flag_id, code, raised_by_step, message }) => ({ flag_id, code, raised_by_step, message })),
      kill: (id, reason, evidence) => { throw new KillError(id, reason, evidence); },
      async callModel(partial) {
        // K4 pre-call guard (14A.6): total committed + in-attempt usage against the effective per-run cap
        // (the policy cap, or the higher cap a Run Owner set when continuing this run).
        const cap = orch.effectiveCap(run.run_id);
        const spent = orch.store.getRun(run.run_id).token_total + usage.input_tokens + usage.output_tokens;
        if (spent >= cap) throw new KillError('K4', `Token cap reached before call (${spent} >= ${cap}).`, { spent, cap });
        const envelope = buildRequestEnvelope({
          run_id: run.run_id, step, attempt, revision, request: this.request,
          kb_refs: def.kbRefs, open_flags: this.openFlags(), open_escalations: [], instruction_version: def.instructionKb, ...partial,
          // Section 21.11: a schema retry carries the validation errors. Done here once for EVERY step so no step can forget it.
          inputs: { ...partial.inputs, ...(validationErrors?.length && !partial.inputs?.previous_validation_errors ? { previous_validation_errors: validationErrors } : {}),
            ...(feedback ? { critic_feedback: feedback } : {}) },
        });
        const envErrs = validateRequestEnvelope(envelope);
        if (envErrs.length) throw new Error(`Internal: invalid request envelope: ${envErrs.join('; ')}`);
        const t0 = performance.now();
        const providerName = orch.providers.current().name;
        let out;
        try { out = await orch.providers.current().call(envelope); } catch (e) {
          orch.say(`${orch.stepLabel(step)} model call failed (${providerName}): ${e?.code ?? 'ERROR'}, retryable: ${e?.retryable === false ? 'no' : 'yes'}.`);
          throw e;
        }
        const meta = out.response && typeof out.response === 'object' ? out.response.agent_meta : null;
        const searches = meta?.web_search_requests ?? meta?.web_search_calls ?? 0;
        orch.say(`${orch.stepLabel(step)} model call succeeded (${providerName}${out.usage.model ? ` ${out.usage.model}` : ''}): ${out.usage.input_tokens} tokens in, ${out.usage.output_tokens} out${searches ? `, ${searches} web search(es)` : ''}, ${Math.round(performance.now() - t0)} ms.`);
        usage.input_tokens += out.usage.input_tokens;
        usage.output_tokens += out.usage.output_tokens;
        usage.model = out.usage.model;
        usage.calls++;
        let response = out.response;
        usage.lastModelOutput = typeof response === 'string' ? response : (response?.output ?? response); // for the failed-attempt excerpt only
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
      // A change remains pending until its recalculation commits. If the new inputs still
      // trigger the escalation, the same transaction records a fresh open episode.
      if (step === 2 || step === 7) {
        const decisions = this.store.listDecisions(run_id);
        for (const flag of this.store.listFlags(run_id)) {
          if (flag.status !== 'open' || !(step === 2 ? ['E1', 'E2'].includes(flag.code) : flag.code === 'E7')) continue;
          const changes = decisions.filter(d => d.escalation_id === flag.flag_id && d.decision === 'change');
          if (!ESCALATIONS[flag.code].decision_roles.every(role => changes.some(d => d.role === role))) continue;
          const decision = changes.at(-1);
          this.store.clearFlag(run_id, flag.flag_id, { cleared_by: decision.decided_by, reason: decision.reason });
        }
      }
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
      // Critic send-back (Section 6.3): one target and all its dependent later steps are invalidated.
      // Earlier attempts stay in the audit history; only step_current pointers change.
      const isSendBack=step===8 && res.output?.verdict==='send_back';
      const target = res.output?.step;
      const sendBackCount = isSendBack
        ? this.store.listStepResults(run_id, 8).filter(r => r.status === 'sent_back' && r.output.step === target).length
        : 0;
      const needsReview = isSendBack && sendBackCount >= 3;
      if (needsReview) {
        raised.push(...raiseFlags(this.store, run_id, 8, [{
          code: 'E8', message: `Critic requested send-back #${sendBackCount} to Step ${target}. Run Owner review required.`,
        }]));
      } else if (isSendBack) {
        for (const rerun of criticRerunSteps(target)) this.store.clearCurrent(run_id, rerun);
      }
      if (stepStatus === 'returned') runStatus = 'returned';
      else if (isSendBack) {
        runStatus = needsReview ? 'awaiting_human' : 'running';
        current_step = needsReview ? 9 : target;
      }
      else if(step===8){runStatus='awaiting_human';current_step=9;}
      else if (step >= STEP_MAX) runStatus = 'completed';
      else if (stepStatus === 'revise' && RERUN_ON_CHANGE[step]?.on_revise?.length) {
        // Step 4 revise -> back to Step 3 with the next posting revision (Section 6.3, 21.10 on_revise).
        runStatus = 'running'; current_step = RERUN_ON_CHANGE[step].on_revise[0];
      } else {
        runStatus = 'running'; current_step = step + 1;
        while(current_step <= 8 && this.accepted(run_id,current_step)) current_step++;
      }
      assertTransition('running', runStatus);
      this.store.updateRun(run_id, { status: runStatus, current_step });

      this.audit.entry({
        run_id, step, agent: def.agent, instruction_version: def.instructionKb, timestamp: utcNow(this.clock()), asked_by: actor.username,
        retrieved: { kb_files_read: def.kbRefs, request_snapshot: run.request, attempt, revision, sources_registered: srcs.registered, sources_dropped: srcs.dropped, calculations: calcs, pricing: priced ? 'configured' : 'PRICING_UNVERIFIED', ...(res.retrieved ?? {}) },
        answer_summary: res.summary ?? `Step ${step} ${stepStatus}.`,
        flags_raised: raised.map((f) => f.code),
        next_action: runStatus === 'returned' ? 'return to requester for correction' : runStatus === 'running' ? `await step ${current_step}` : runStatus,
      });
      this.say(`${this.stepLabel(step)} ${STEP_WORDS[stepStatus] ?? stepStatus} on ${run_id}.`);
      if (runStatus === 'awaiting_human') this.say(`Run ${run_id} is now waiting for human decisions.`);
      else if (runStatus === 'returned') this.say(`Run ${run_id} was returned to the requester for correction.`);
      else if (runStatus === 'completed') this.say(`Run ${run_id} is complete.`);
      if (step === 10 && runStatus === 'completed') this.say(`Final package assembled for ${run_id}: ${Object.keys(res.output.final_plan.figures).length} figures, integrity verified: ${this.verifyPackage(run_id)?.verified ? 'yes' : 'no'}.`);
      return { run: this.store.getRun(run_id), result: this.store.getLatestResult(run_id, step), replayed: false };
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
      this.say(`${this.stepLabel(step)} stopped ${run_id}: ${err.kill_id}.`);
      return { run: this.store.getRun(run_id), result: this.store.getCurrentResult(run_id, step), replayed: false };
    });
  }

  /**
   * Bounded, key-redacted excerpt of what the model actually returned, kept on a FAILED schema attempt so a live failure can be diagnosed
   * (fictional hiring data only). Never put in event-log sentences; step results are only exposed through the existing API shapes.
   */
  modelOutputExcerpt(output) {
    if (output === undefined || output === null) return null;
    let text;
    try { text = typeof output === 'string' ? output : JSON.stringify(output); } catch { text = String(output); }
    return this.keyRedactor.redactString(text ?? '').slice(0, 6000);
  }

  commitFailedAttempt({ run, step, attempt, revision = 1, def, code, message, validation, usage, started_at, actor, excerpt }) {
    this.store.tx(() => {
      this.store.insertStepResult({ run_id: run.run_id, step, attempt, revision, status: 'failed', output: { error_code: code, message, validation, ...(excerpt !== undefined ? { model_output_excerpt: excerpt } : {}) },
        input_tokens: usage.input_tokens, output_tokens: usage.output_tokens, model_id: usage.model, started_at, finished_at: utcNow(this.clock()) });
      this.usageCommit(run.run_id, usage); // billable usage counts even when parsing/validation fails (14A.6)
      this.audit.entry({ run_id: run.run_id, step, agent: def.agent, instruction_version: def.instructionKb, timestamp: utcNow(this.clock()), asked_by: actor.username,
        retrieved: { attempt, technical_failure: code }, answer_summary: `Attempt ${attempt} failed: ${code}`, next_action: 'automatic retry if attempts remain' });
      this.say(`${this.stepLabel(step)} attempt ${attempt} on ${run.run_id} failed (${code}).`);
    });
  }
}
