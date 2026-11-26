# Cross-Member Information Requests (Section 21.13 format)

Requesting module: **Member 1 (Somya) - Handoff A platform/Step 1**. Responses must be recorded in the authoritative artifact
(contract-change log, KB file, or `docs/decisions.md`), not left in chat. Members: M1 Somya, M2 Jessica, M3 Fia (Decision D8 resolved).

## REQ-1 - Decide the agent-call envelope and the `closed` state (CC-001, CC-002)

| Field | Content |
|---|---|
| 1. Requesting module | Member 1 - agent-call envelope, run state machine |
| 2. Responsible | **All three members** (shared contract; Section 18.1 needs all three approvals) |
| 3. Needed | (a) CC-001: Section 21.3 and Appendix B define different "frozen" envelopes. Choose one: **A)** Section 21.3 authoritative, Appendix B informative (current implementation, no change); **B)** additive merge of 21.3 + `usage`, `diagnostics`, `flags_cleared_requests`. (b) CC-002: Section 6.1 allows `closed` but the frozen run-status enum lacks it. Choose: **A)** keep the enum; represent "reject/close" via a Step 9 `reject` decision on a killed/failed/returned run (no new status); **B)** add `closed` to the enum with a contract version bump. |
| 4. Why / blocked | (a) Every step's agent interface; M2 starts Steps 2-5 on 21.3 unless told otherwise. (b) Blocks only M3's Step 9 human reject and K3 confirm; M1's final recovery wiring. |
| 5. Response format | `CC-001: A` or `B`; `CC-002: A` or `B` (plus one line if B). |
| 6. Placeholder allowed? | No. Implementation continues on 21.3 / enum-as-is meanwhile. |
| 7. Fits Core Contract v1.1? | A/A = yes, no change. Any B = contract-change proposal (Section 18.1, version bump, migration). |
| 8. Tests to rerun | `tests/contracts.test.mjs`, `orchestration.test.mjs`, `handoff-a.test.mjs`, M3's Step 9 tests. |
| Needed by | Before M2 registers Step 2 (CC-001); before M3 starts Step 9 (CC-002). |

## REQ-2 - Approve KB-TEST-v1 fixtures and calibrate T2

| Field | Content |
|---|---|
| 1. Requesting module | Member 1 - `KB-TEST-v1` (custodian "M1 with team") |
| 2. Responsible | **Member 2 (Jessica)** for pay values; all three approve fixtures (KB-TEST authority) |
| 3. Needed | (a) Approve or correct the draft values for T1-T5 and G4 in `app/kb/KB-TEST-v1.json` (fictional role Marketing Analyst, Charlotte NC, budgets 68k-82k; T3 biased wording; T4 14 days; T5 missing location and budget). (b) A realistic T2 budget range ~20% below the real BLS p50 for the chosen occupation/area. (c) Demo roles/locations if you want different ones (Decision D5, OPEN). |
| 4. Why / blocked | T2 (E1 + C4) cannot be validated end-to-end without a p50-calibrated budget. T1/T3 "near market" needs a p50 too. Does not block Step 1 or Handoff A. |
| 5. Response format | A `KB-TEST-v2.json` (new version, change note, `status` = approved) or a table `fixture id -> field values`. |
| 6. Placeholder allowed? | Yes, already marked `DRAFT_PENDING_TEAM_APPROVAL`; must not be used to pass an acceptance test as approved. |
| 7. Fits Core Contract v1.1? | Yes (KB data only; field names unchanged). |
| 8. Tests to rerun | `kb.test.mjs`, `step1.test.mjs` (canonical fixtures), the M2 T2 flow. |

## REQ-3 - Confirm Member 1's implementation defaults

| Field | Content |
|---|---|
| 1. Requesting module | Member 1 - Step 1 and persistence conventions |
| 2. Responsible | **Member 2 and Member 3** (consumers); Member 1 applies the result |
| 3. Needed | Confirm or correct (details in `docs/decisions.md`): DEC-02 start-date flag `START_DATE_SOON`, raised when < 28 days, past date invalid; DEC-03 return reasons in `missing_fields` + output flags; DEC-06 flag ids `F1..`, statuses `open`/`cleared`; DEC-07 `step_current` pointer table for "current result"; DEC-10 persona usernames equal role ids; DEC-11 shape of `prompt_versions_json`. |
| 4. Why / blocked | M3's E7 reads the Step 1 flag; M2/M3 write flags and decisions using these conventions. Nothing blocked now; changes after Steps 2-9 exist cost migrations. |
| 5. Response format | `DEC-xx: confirmed` or `DEC-xx: change to <proposal>` per item. |
| 6. Placeholder allowed? | n/a (already implemented, behavior documented). |
| 7. Fits Core Contract v1.1? | Yes (implementation choices inside the contract). Any change to a persisted field shape needs a migration note. |
| 8. Tests to rerun | `step1.test.mjs`, `persistence.test.mjs`, `orchestration.test.mjs`. |

## Also for the team (no request needed, record the outcome)

- **D1** accountable owner of the master repo/deployment: not yet assigned in writing.
- **D8** resolved by the kickoff mail: Somya = Member 1, Jessica = Member 2, Fia = Member 3.
- **D2** (provider key ownership/payment) and **D5** (demo roles/locations) remain OPEN; D2 matters only before live paid calls.

## Member 2 responses (Jessica, 2026-11-21)

- **REQ-1:** `CC-001: A` (Section 21.3 authoritative; Steps 2-5 are built on it). `CC-002: A` (keep the enum; Member 3 decides the Step 9 reject representation). Pending Member 3's vote for the three-member approval.
- **REQ-2:** answered with `app/kb/KB-TEST-v2.json`. T2 budget $56,000-$66,000 against the real BLS OEWS May 2025 p50 of $82,930 (13-1161, Charlotte metro 16740): max is 20.4% below p50, C4 = -26.4%, E1. T1/T3/T4 values kept (C4 = -9.6%, no E1). Status stays `DRAFT_PENDING_TEAM_APPROVAL` until Somya and Fia approve. D5: Member 2 is fine keeping Marketing Analyst / Charlotte, NC.
- **REQ-3:** DEC-02, DEC-03, DEC-06, DEC-07, DEC-10, DEC-11: confirmed by Member 2 (Steps 2-5 use them as documented). DEC-08: implemented (`revision` now increments on Step 4 `revise`, see DEC-21).

## Member 3 implementation recommendation (2026-11-24)

- **REQ-1 — CC-001: A; CC-002: A.** The candidate uses §21.3 envelopes and the frozen status enum. A Step 9 rejection is auditable, keeps the run at `awaiting_human` and blocks sign-off. Confirmed K3 stays `killed`. These are implementation recommendations for team confirmation.
- **REQ-2 — KB-TEST-v2.** Accepted as the mock verification fixture for Handoff C. T2 exercises E1 and two scenarios on Marketing Analyst / Charlotte. The artifact retains its draft status pending team approval.
- **REQ-3.** See the Member 3 decisions in `docs/decisions.md` and the outstanding requests in `MEMBER3_CROSS_MEMBER_REQUESTS.md`.

## Member 1 final-block requests (2026-11-26)

### REQ-4 - Vote on CC-005 (new) and CC-004 (Jessica)
| Field | Content |
|---|---|
| 1. Requesting module | Member 1 - run state machine, Step 10 |
| 2. Responsible | **Jessica (M2) and Fia (M3)** for both; Fia already proposed CC-004 |
| 3. Needed | **CC-005:** approve (or reject) the one added transition `running -> completed` (Section 6.1 never lists a route to `completed`). **CC-004 (Jessica only):** confirm Step 2 is safe to rerun from a Step 9 budget change; Somya and Fia already approve amending the registry. |
| 4. Why / blocked | CC-005 is implemented so Step 10 can complete a run; if rejected, the alternative route changes the contract too. CC-004: the frozen registry is not edited until all three vote. |
| 5. Response format | `CC-005: approve/object (+ reason)`; `CC-004: approve/object`. |
| 6. Placeholder allowed? | No (CC-005 is already live behind the pending-approval note in `contracts/transitions.mjs`). |
| 7. Fits Core Contract v1.1? | CC-005 is an additive contract change (Section 18.1). CC-004 amends `RERUN_ON_CHANGE`. |
| 8. Tests to rerun | `contracts.test.mjs`, `final-package.test.mjs`, `regression.test.mjs`, `member3-integration.test.mjs`, `m2-steps.test.mjs`. |

### REQ-5 - Step 3 copies the internal hiring reason into the public posting (Jessica)
Observed in the final packages: the posting summary ends with `Role context: <reason_for_hire>` (for example "Role context: Backfill for a fictional departing analyst.", or the raw reason text on T3/G1/G3). `reason_for_hire` is an internal business reason, not posting copy. Please decide whether Step 3 should omit or neutralize it. Not changed by Member 1 (Step 3 is Member 2's module). Rerun `m2-steps.test.mjs` and `final-package.test.mjs`/`regression.test.mjs` after any change.

### REQ-6 - Approvals still owed by the team
`KB-TEST-v2` (Somya + Fia), `KB-COST-v2`, `KB-INT-v1`, `KB-GLOSS-v1`, `KB-COMP/SRC/LANG/SYN/COST-v1` (Compensation Reviewer / Compliance Reviewer per Section 9). The package discloses their draft status until approved.
