// Core Contract v1.1, Section 6.1 - run state machine.
// CONTRACT NOTE CC-005 (2026-11-26, pending Jessica/Fia approval): Section 6.1 defines `completed` ("Step 10 package
// persisted") but lists it as the next state of no state, so the spec's own end state was unreachable. The single
// additive transition running -> completed was added (M1 approved); every other transition is unchanged.
// CONTRACT NOTE CC-002: Section 6.1 lists "closed" as an allowed target, but "closed" is not a member of the frozen
// run-status enum (21.1). The enum wins: "closed" is NOT implemented in Handoff A. Close/reject semantics belong to
// Member 3 (Step 9 human reject) and must be settled via the contract-change process before they are built.
import { deepFreeze } from './util.mjs';

export const RUN_TRANSITIONS = deepFreeze({
  created: ['running'],                                  // Section 6.1: created -> running only
  running: ['running', 'returned', 'awaiting_human', 'completed', 'killed', 'failed'], // 'completed' = CC-005
  returned: ['created'],                                 // after request edit
  awaiting_human: ['running'],
  completed: [],
  killed: ['running'],                                   // K1 restart, K3 dismiss, K4 continue (authorization is the caller's job)
  failed: ['running'],                                   // manual retry
});

export const canTransition = (from, to) => (RUN_TRANSITIONS[from] ?? []).includes(to);

export class TransitionError extends Error {
  constructor(from, to) {
    super(`Illegal run transition ${from} -> ${to}`);
    this.code = 'ILLEGAL_TRANSITION';
    this.from = from;
    this.to = to;
  }
}

export function assertTransition(from, to) {
  if (!canTransition(from, to)) throw new TransitionError(from, to);
}
