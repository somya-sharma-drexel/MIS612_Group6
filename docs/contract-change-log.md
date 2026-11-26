# Contract-change log (Section 18.1)

Core Contract v1.1 is FROZEN. Nothing in the repository changes it. The items below are **conflicts/ambiguities found in the
specification itself** while implementing Handoff A. The implementation follows the stated rule; the **team must resolve**
each before the affected later block starts. Do not silently reinterpret.

## CC-001 - Two different "frozen" agent-call envelopes (Section 21.3 vs Appendix B)

- **Requirement:** Section 21.3 defines the request envelope `{run_id, step, attempt, revision, request, inputs, kb_refs[],
  open_flags[], open_escalations[], instruction_version}` and response envelope `{run_id, step, status, output,
  flags_raised[], escalations_raised[], sources[], questions_for_humans[], agent_meta}`. Appendix B lists a different set
  (request: `run_id; step; attempt; revision; prompt_version; kb_versions; request_refs; inputs; open_flags;
  source_register_refs; settings_version`; response: `step; status; output; sources[]; flags_raised[];
  flags_cleared_requests[]; questions_for_humans[]; usage{...}; diagnostics{schema_version}`) and also calls itself frozen.
- **Why implementation cannot satisfy both:** field sets differ (e.g. `kb_refs` vs `kb_versions`; `agent_meta` vs
  `usage/diagnostics`; Appendix B has `flags_cleared_requests`, 21.3 has `escalations_raised`).
- **Current behavior:** Section 21.3 is implemented because Section 21 is the named Core Contract and Appendix B calls its
  envelope "recommended". Token usage is **not** read from the envelope: the provider adapter returns it beside the response
  (satisfies both). All envelope code is in one file: `app/contracts/envelope.mjs`.
- **Proposed resolution:** declare Section 21.3 authoritative and mark Appendix B informative (no code change), **or** approve
  an additive merge (21.3 + `usage`, `diagnostics`, `flags_cleared_requests`).
- **Affected:** every step's agent interface (M2, M3, final M1); mock/real adapters.
- **Tests to rerun on any change:** `tests/contracts.test.mjs` (envelope), `tests/orchestration.test.mjs`, `tests/handoff-a.test.mjs`.
- **Status:** **RESOLVED 2026-11-26 - option A.** Votes: M1 Somya `A`, M2 Jessica `A`, M3 Fia `A` (all three, Section 18.1). Section 21.3 is
  authoritative; Appendix B is informative only. No code change; contract version stays v1.1.

## CC-002 - Section 6.1 allows a `closed` run state that is not in the frozen enum (21.1)

- **Requirement:** Section 6.1 lists `closed` as an allowed next state of `returned`, `awaiting_human` (and `failed`, `killed`
  via K3 confirm); Section 21.1 / 15.4.2 freeze the run-status enum as `created, running, returned, awaiting_human, completed,
  killed, failed` - `closed` is absent.
- **Why implementation cannot satisfy both:** a persisted `closed` status would violate the frozen enum and the DB CHECK.
- **Current behavior:** the enum wins. No `closed` transition exists (`app/contracts/transitions.mjs`). Nothing in Handoff A
  needs it (a returned run can only be edited; abandonment is out of scope).
- **Proposed resolution:** decide how "reject/close" is represented (e.g. a Step-9 decision `reject` on a `killed`/`failed`
  run, or add `closed` to the enum via Section 18.1 with a version bump) **before Member 3 builds Step 9 human reject / K3 confirm**.
- **Affected:** Member 3 (Step 9, K3 review), Member 1 final recovery wiring.
- **Tests to rerun:** `tests/contracts.test.mjs` (state machine), any Step 9 reject tests.
- **Status:** **RESOLVED 2026-11-26 - option A.** Votes: M1 Somya `A`, M2 Jessica `A`, M3 Fia `A` (all three, Section 18.1). The run-status enum is
  unchanged (no `closed`). A Step 9 rejection is a recorded decision that keeps the run at `awaiting_human` and blocks sign-off; a confirmed K3
  stays `killed` (DEC-34). Step 10 must refuse to assemble a rejected run.

## CC-003 - Request fields `required` column partially lost in the PDF text layer (informational)

The PDF's field table lost some "Required" cells. The spec `.docx` was used to confirm types and `string[]`. `budget_min`/
`budget_max` are treated as required because T5 ("Missing location and budget") must cause a Step 1 return. No conflict,
recorded for traceability. **Status:** CLOSED unless the team disagrees.

## Member 2 note (2026-11-21) - no contract change

Handoff B changed **no** frozen interface (`app/contracts/**` untouched). Shared orchestrator behavior was extended inside v1.1
(revision counter, revise routing, `escalated` accepted, read-only ctx views), recorded as DEC-21/DEC-22. M2 votes `A` on CC-001 and CC-002.

## CC-004 - A Step 9 budget change must recompute C4/E1, but Section 21.10 starts the rerun at Step 3

- **Requirement:** Section 21.10 and `RERUN_ON_CHANGE.step9_pay_change`: "3 -> 4, then affected 5/7 as needed, then 8". Section 8.5 also
  lists "Step 2 approved pay / C4 -> Steps 3-5-7-8". Section 21.6 defines C4 from the request budget and the BLS p50, and Step 2 is the step
  that computes C4 and raises E1/E2.
- **Why the frozen chain is not sufficient:** a human budget change edits the request budget. Rerunning from Step 3 would leave C4 and the E1/E2
  flag computed from the old budget, so the human decision would not clear (or would wrongly keep) the escalation it was meant to resolve.
- **Current behavior (DEC-32):** an authorized budget change restarts at Step 2 and invalidates every dependent step; a start-date change reruns
  Step 7 and Step 8 exactly as Section 21.10 states. `RERUN_ON_CHANGE` itself is NOT edited.
- **Proposed resolution:** amend Section 21.10 and the registry to `Step 9 budget change: 2 -> 3 -> 4, then 5/6/7 as needed, then 8`, **or**
  keep the frozen chain and add a deterministic C4/E1 recomputation hook that does not call the model.
- **Affected:** `server/orchestrator/index.mjs` (`decideHuman`), `contracts/registries.mjs` (only if the first option is chosen),
  `tests/member3-integration.test.mjs` (E1 budget change), Step 2 token spend on a rerun.
- **Tests to rerun on any change:** `tests/member3-integration.test.mjs` (E1 and E7 change tests), `tests/m2-steps.test.mjs`, `tests/contracts.test.mjs`.
- **Status:** OPEN - needs all three members (Section 18.1). Until approved, the seam "9 pay/start changes rerun affected steps" is
  demonstrated against the behavior above, not against the literal frozen chain.
- **Votes (2026-11-26):** M3 Fia (proposer) = amend the registry. **M1 Somya = approve option 1 (amend `RERUN_ON_CHANGE` / Section 21.10 so a Step 9
  budget change reruns 2 -> 3 -> 4, then 5/6/7 as needed, then 8).** M2 Jessica = **pending** (her Steps 2-5 are what rerun; she must confirm Step 2 is safe
  to rerun from Step 9). The frozen registry is **not edited until M2 votes**; once she approves, Somya makes the registry/doc update with a version
  note and reruns the tests listed above.


## CC-005 - Section 6.1 defines `completed` but no transition leads to it

- **Requirement:** Section 6.1: `completed` = "Step 10 package persisted" (also FR-12, SC-1, Section 16.5 final gate). The same table lists the allowed next
  states of `running` as `running, returned, awaiting_human, killed, failed` and of `awaiting_human` as `running` (for rerun/Step 10) and `closed`.
  No state lists `completed` as a next state, so a run could never legally reach the spec's own end state.
- **Why the frozen table cannot be satisfied as written:** persisting the Step 10 package must move the run to `completed`; `assertTransition` refuses
  every route to it. Step 10 failed at its final commit with `ILLEGAL_TRANSITION` on the first end-to-end run.
- **Change made (2026-11-26, Somya/M1 approved):** one additive transition, `running -> completed`, in `app/contracts/transitions.mjs`.
  All other transitions, the status enum and every persisted field are unchanged. Step 10 runs while the run is `running` at step 10 after sign-off.
- **Affected:** Step 10 (M1). No Member 2 or Member 3 behavior changes; no run status is added or renamed; existing runs need no migration.
- **Tests to rerun:** `tests/contracts.test.mjs` (state-machine matrix, updated), `tests/final-package.test.mjs`, the full suite.
- **Status:** **IMPLEMENTED, PENDING approval from M2 Jessica and M3 Fia** (Section 18.1 needs all three). If either objects, the alternative is routing
  `awaiting_human -> completed`; that also changes the contract, so it needs the same approvals.
