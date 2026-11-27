// "Runs Awaiting Decision" for the signed-in persona (home page). Pure read of the store, using the SAME role rules the
// orchestrator enforces: governed escalations route to ESCALATIONS[code].decision_roles, the latest decision per role is the
// effective one, final sign-off is the Run Owner's once every governed escalation is decided and the critic approved,
// retry belongs to the submitter or Run Owner, restart/continue to the Run Owner, K3 review to compliance reviewer or Run Owner.
import { ESCALATIONS, STEPS } from '../../contracts/index.mjs';

const K3_REVIEW_ROLES = ['compliance_reviewer', 'run_owner'];
const stepName = (n) => STEPS[n]?.name ?? `step ${n}`;

/** What (if anything) this person owes on one run: [{ kind, text }]. */
export function needsFrom(store, user, run) {
  const needs = [];
  if (run.status === 'awaiting_human') {
    const flags = store.listFlags(run.run_id);
    const decisions = store.listDecisions(run.run_id);
    if (decisions.some((d) => d.decision === 'reject')) return needs; // a rejected plan is closed: nobody owes anything
    const openGoverned = flags.filter((f) => f.status === 'open' && ESCALATIONS[f.code]);
    for (const f of openGoverned) {
      if (!ESCALATIONS[f.code].decision_roles.includes(user.role)) continue;
      const mine = decisions.some((d) => d.escalation_id === f.flag_id && d.role === user.role);
      if (!mine) needs.push({ kind: 'decision', text: `${f.code} needs your decision` });
    }
    if (user.role === 'run_owner' && !openGoverned.length && !store.getCurrentResult(run.run_id, 9)
      && store.getCurrentResult(run.run_id, 8)?.output?.verdict === 'approve') {
      needs.push({ kind: 'signoff', text: 'Ready for your sign-off' });
    }
  } else if (run.status === 'failed') {
    if (run.created_by === user.username || user.role === 'run_owner') needs.push({ kind: 'retry', text: `Step ${run.current_step} (${stepName(run.current_step)}) failed - retry` });
  } else if (run.status === 'killed') {
    const kill = (run.kill_reason ?? '').slice(0, 2);
    if (kill === 'K3' && K3_REVIEW_ROLES.includes(user.role)) {
      const open = store.listFlags(run.run_id).some((f) => f.status === 'open' && f.code === 'K3');
      if (open) needs.push({ kind: 'review', text: 'Stopped for scope review - dismiss or confirm' });
    } else if (kill === 'K1' && user.role === 'run_owner') needs.push({ kind: 'restart', text: `Step ${run.current_step} stopped - restart needed` });
    else if (kill === 'K4' && user.role === 'run_owner') needs.push({ kind: 'continue', text: 'Stopped at the token cap - continue or leave stopped' });
  }
  return needs;
}

/** Runs this person can see that need something from them, newest first. */
export function awaitingFor(store, user) {
  if (user.role === 'viewer') return [];
  const out = [];
  for (const run of store.listRunsVisibleTo(user)) {
    const needs = needsFrom(store, user, run);
    if (needs.length) out.push({ run, needs });
  }
  return out;
}

/** Past Runs: finished or ended runs (decisions complete or never required). Excludes running and awaiting_human. */
export const PAST_STATUSES = ['completed', 'failed', 'killed', 'returned'];
