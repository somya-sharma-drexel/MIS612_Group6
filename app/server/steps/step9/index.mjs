// Step 9 - Human Checkpoint (Member 3). Section 3, 7, 21.4. Human-only: no agent and no model call.
// This file is the pure policy (role routing, reasons, change validation, sign-off rules, rerun sets). The orchestrator
// persists decisions, clears flags and performs the transitions and reruns.
import { ESCALATIONS, RERUN_ON_CHANGE } from '../../../contracts/registries.mjs';

export function validateHumanDecision({ actor, flag, decision, reason }) {
  const errors = [];
  const roles = ESCALATIONS[flag?.code]?.decision_roles;
  if (!roles) errors.push('Unknown governed escalation');
  else if (!roles.includes(actor?.role)) errors.push('FORBIDDEN: decision must be made by assigned role');
  if (!['approve', 'change', 'reject'].includes(decision)) errors.push('Decision must be approve, change or reject');
  if (typeof reason !== 'string' || !reason.trim()) errors.push('Reason required');
  return errors;
}

export function normalizeChange(code, value) {
  if (code === 'E7') {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const day = new Date(value + 'T00:00:00Z');
    return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value ? value : null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { min = value.budget_min, max = value.budget_max } = value;
  return Number.isFinite(min) && Number.isFinite(max) && min > 0 && max >= min
    ? { budget_min: min, budget_max: max } : null;
}

export function validateFinalSignoff({ actor, reason, openFlags, decisions }) {
  if (actor?.role !== 'run_owner') return 'FORBIDDEN';
  if (typeof reason !== 'string' || !reason.trim()) return 'REASON_REQUIRED';
  if (decisions.some(d => d.decision === 'reject')) return 'REJECTED';
  if (openFlags.some(f => f.status === 'open' && ESCALATIONS[f.code])) return 'OPEN_ESCALATIONS';
  return null;
}

export function affectedStepsAfterHumanChange(field) {
  const matrix = field === 'pay_range' ? RERUN_ON_CHANGE.step9_pay_change
    : field === 'requested_start_date' ? RERUN_ON_CHANGE.step9_start_date_change : null;
  if (!matrix) throw new Error('Unknown human change field');
  return [...new Set([...matrix.always, ...(matrix.as_needed ?? [])])].sort((a, b) => a - b);
}
