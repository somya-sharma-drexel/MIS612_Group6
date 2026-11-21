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
- **Status:** OPEN - needs all three members.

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
- **Status:** OPEN - blocks Member 3's human-reject work only.

## CC-003 - Request fields `required` column partially lost in the PDF text layer (informational)

The PDF's field table lost some "Required" cells. The spec `.docx` was used to confirm types and `string[]`. `budget_min`/
`budget_max` are treated as required because T5 ("Missing location and budget") must cause a Step 1 return. No conflict,
recorded for traceability. **Status:** CLOSED unless the team disagrees.

## Member 2 note (2026-11-21) - no contract change

Handoff B changed **no** frozen interface (`app/contracts/**` untouched). Shared orchestrator behavior was extended inside v1.1
(revision counter, revise routing, `escalated` accepted, read-only ctx views), recorded as DEC-21/DEC-22. M2 votes `A` on CC-001 and CC-002.
