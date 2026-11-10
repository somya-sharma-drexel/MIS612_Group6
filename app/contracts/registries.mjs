// Core Contract v1.1 - frozen registries: C1-C8 (21.6), E1-E8 (21.7), K1-K4 (21.8), steps (21.4),
// dependency/rerun (8.5, 21.10), personas (14A.2).
import { deepFreeze } from './util.mjs';

export const CALCULATIONS = deepFreeze({
  C1: { name: 'Median of comparable job-ad midpoints', unit: 'currency', input_owner: 'M2' },
  C2: { name: 'BLS-vs-ads disagreement %', unit: 'percent', input_owner: 'M2' },
  C3: { name: 'Live BLS vs snapshot difference %', unit: 'percent', input_owner: 'M2' },
  C4: { name: 'Budget gap % vs BLS p50 (signed)', unit: 'signed percent', input_owner: 'M2' },
  C5: { name: 'Channel cost total', unit: 'currency', input_owner: 'M2' },
  C6: { name: 'Projected start date + week-by-week timeline', unit: 'date + timeline', input_owner: 'M3' },
  C7: { name: 'Projected cost per hire', unit: 'currency', input_owner: 'M3' },
  C8: { name: 'Recruiter hours', unit: 'hours', input_owner: 'M3' },
});

// Persona role identifiers (implementation decision; spec Section 3 names the roles but not machine ids).
export const PERSONA_ROLES = deepFreeze(['hiring_manager', 'run_owner', 'compensation_reviewer', 'compliance_reviewer', 'viewer']);

export const ESCALATIONS = deepFreeze({
  E1: { trigger: 'C4 < -10%', decision_roles: ['hiring_manager', 'compensation_reviewer'], blocks_before_step9: false, implementation_owner: 'M2' },
  E2: { trigger: 'C4 > +10%', decision_roles: ['compensation_reviewer'], blocks_before_step9: false, implementation_owner: 'M2' },
  E3: { trigger: 'C2 > 15% or C3 > 15%', decision_roles: ['compensation_reviewer'], blocks_before_step9: false, implementation_owner: 'M2' },
  E4: { trigger: '< 3 qualifying job ads', decision_roles: ['compensation_reviewer'], blocks_before_step9: false, implementation_owner: 'M2' },
  E5: { trigger: 'Compliance ambiguity / new location rule', decision_roles: ['compliance_reviewer'], blocks_before_step9: 'final_posting', implementation_owner: 'M2' },
  E6: { trigger: 'Third failed Step 4 review', decision_roles: ['compliance_reviewer'], blocks_before_step9: 'final_posting', implementation_owner: 'M2' },
  E7: { trigger: 'C6 projected start after REQ.requested_start_date', decision_roles: ['hiring_manager'], blocks_before_step9: false, implementation_owner: 'M3' },
  E8: { trigger: 'Third Step 8 send-back for same step', decision_roles: ['run_owner'], blocks_before_step9: false, implementation_owner: 'M3' },
});

export const KILLS = deepFreeze({
  K1: { condition: 'Package number has no valid REQ/KB/S/C trace reference', behavior: 'status=killed; record path/value/reference failure' },
  K2: { condition: 'Later output removes/overrides an open flag without authorized logged reason', behavior: 'status=killed; preserve flag; log conflict; terminal' },
  K3: { condition: 'Output names/describes/evaluates a real individual as candidate', behavior: 'stop for human review; no candidate-related processing' },
  K4: { condition: 'Running token spend exceeds per-run cap', behavior: 'status=killed; record usage/cap; baseline cap 500000' },
});

export const STEPS = deepFreeze({
  1: { name: 'Intake', agent: true, owner: 'M1', web_search: false },
  2: { name: 'Market pay analyst', agent: true, owner: 'M2', web_search: true },
  3: { name: 'Job description writer', agent: true, owner: 'M2', web_search: false },
  4: { name: 'Bias & compliance reviewer', agent: true, owner: 'M2', web_search: true },
  5: { name: 'Sourcing strategist', agent: true, owner: 'M2', web_search: true },
  6: { name: 'Interview designer', agent: true, owner: 'M3', web_search: true },
  7: { name: 'Planner', agent: true, owner: 'M3', web_search: true },
  8: { name: 'Red-team critic', agent: true, owner: 'M3', web_search: false },
  9: { name: 'Human checkpoint', agent: false, owner: 'M3', web_search: false },
  10: { name: 'Package assembler', agent: true, owner: 'M1', web_search: false },
});

/** Exact top-level output keys per step (Section 21.4). Steps 2-10 validators belong to their owners. */
export const STEP_OUTPUT_KEYS = deepFreeze({
  1: ['status', 'missing_fields', 'flags', 'validated_request'],
  2: ['soc_code', 'area', 'bls', 'job_ads', 'notes'],
  3: ['title', 'summary', 'responsibilities', 'required', 'preferred', 'pay_range', 'work_mode', 'location', 'eeo_statement', 'questions_for_humans'],
  4: ['verdict', 'fixes', 'pay_rule', 'escalations'],
  5: ['channels', 'expected_applicants', 'pay_effect_note'],
  6: ['stages', 'questions', 'rubric', 'removed'],
  7: ['phases', 'recruiter_hours_basis', 'benchmarks', 'scenarios'],
  8: ['verdict', 'step', 'issue', 'checks'],
  9: ['decisions'],
  10: ['final_plan', 'one_page_summary', 'run_summary'],
});

/**
 * Dependency / rerun contract (Section 21.10, 8.5). Data only in Handoff A - the orchestrator's invalidation
 * executor is exercised by Members 2/3 as their steps appear. Old results are superseded, never deleted.
 */
export const RERUN_ON_CHANGE = deepFreeze({
  2: { always: [3, 4, 5, 7, 8] },
  3: { always: [4], if_approved_posting_changes: [5, 6, 7, 8] },
  4: { on_revise: [3], after_approval: [5, 6, 7, 8] },
  5: { always: [7, 8] },
  6: { always: [7, 8] },
  7: { always: [8] },
  step9_pay_change: { always: [3, 4, 8], as_needed: [5, 7] },
  step9_start_date_change: { always: [7, 8] },
});

/** Request-field change invalidates all dependent downstream steps (8.5). */
export const REQUEST_CHANGE_RERUNS_ALL_FROM = 2;
