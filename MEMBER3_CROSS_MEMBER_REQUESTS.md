# Cross-Member Information Requests (Member 3)

The following are specific dependencies for formal Handoff C. The frozen Core Contract v1.1 remains authoritative. No unapproved shared schema change was implemented.

## CMIR-M3-01 — Approval of cost planning assumptions
- **From:** Member 3 / Step 7
- **To:** Compensation Reviewer + Member 2 (KB-COST content owner) / team
- **Need:** Approve or replace `KB-COST-v2.content.planning` hourly rate, per-hire recruiter-hour assumptions, phase lengths and any per-hire cost items with the required basis/evidence.
- **Why:** C6, C7 and C8 must not use made-up figures as official cost policy.
- **Response:** Approved *versioned* KB-COST artifact with effective date, authority and source/assumption basis.
- **Build impact:** Mock/classroom estimates work, official publication blocked.
- **Contract impact:** Configuration-only; keep frozen C6-C8 formulas.
- **After resolution:** Re-run T1/T2/T4, C6-C8 unit tests, final numerical trace and Step 9 date-change tests.

## CMIR-M3-02 — Interview source authority
- **From:** Member 3 / Step 6
- **To:** Member 2 KB-SRC custodian + Compliance Reviewer
- **Need:** Approved web-source policy for interview guidance, with domain list, recency and location-neutral rules.
- **Why:** `KB-SRC-v1` has no `interview` category. We safely refuse unapproved claims instead of forging passing S IDs.
- **Response:** New versioned KB-SRC file (not an in-place overwrite), approved by applicable business authority.
- **Build impact:** Versioned KB-only interview design works; externally sourced guidance blocked.
- **Contract impact:** KB configuration; no change to frozen Step 6 shape.
- **After resolution:** Interview source-fitness tests, Step 6 run, Critic source review.

## CMIR-M3-03 — Final assembly and governance decisions
- **To:** Member 1 and team.
- **Need:** Step 10 assembly and review of DEC-30, DEC-32 and DEC-34. Confirm the E-code external interface with per-episode F# storage, the treatment of rejection with the frozen enum, the generated-output K3 dismissal policy, and the `FINAL_SIGNOFF` pseudo-entry that Step 9 appends to `decisions[]` (it is not an E-code; Step 10 must accept or skip it). Also review DEC-35 (revisable decisions) and DEC-36 (numbers stored as `{value, ref}`).
- **Evidence:** Session-authorized K3 confirmation/dismissal and Step 9 rejection/sign-off are covered by the mock HTTP and orchestration tests. Generated responses that triggered K3 are discarded and rerun on dismissal. Intake dismissal uses deterministic validation.
- **Follow-up:** Verify Step 9 → 10 and the final trace and summary numbers. Review evidence retention and browser accessibility.

## CMIR-M3-04 — Live provider compatibility
- **From:** Member 3 / Steps 6-8
- **To:** Member 1 provider adapter owner
- **Need:** Real working API adapter with structured return envelope, true token accounting and source retrieval, implemented server-side.
- **Why:** Provided Handoff B includes only mock responders; `server/providers/real.mjs` intentionally refuses live calls.
- **Response:** Verified adapter and a safe, credit-limited live-model test with audit evidence. Never send secrets in chat, KB files or commits.
- **Build impact:** Live AI generation cannot currently be demonstrated; mock tests only.
- **Contract impact:** Provider adapter only; frozen step contracts unchanged.
- **After resolution:** Live Steps 6–8, cost/source telemetry, adverse JSON responses and K4 tests.

## CMIR-M3-05 — Review effective inputs and posting revisions
- **To:** Member 2 and Member 1.
- **Need:** Review DEC-32 and DEC-33. C4 and the Step 3 posting lock now receive the same authorized budget via the effective validated request. Confirm where to start a budget rerun and confirm the Step 4 revision reset when a critic handback invalidates the prior review.
- **Evidence:** The Step 3 minimum was observed as 56,000 after editing the original candidate to 83,000. The new integration assertion verifies 83,000 after the rerun.

## CMIR-M3-06 — Budget-change rerun start (contract question CC-004)
- **From:** Member 3 / Step 9 and shared orchestrator
- **To:** Member 1 and Member 2, then all three for Section 18.1
- **Need:** Decide whether a Step 9 budget change restarts at Step 2 (implemented, DEC-32) or follows the literal Section 21.10 chain (3 -> 4, ...) plus a deterministic C4/E1 recompute hook.
- **Why:** C4 and E1/E2 are computed in Step 2 from the request budget; the literal chain would leave them stale after the human edit.
- **Response:** Approve the amendment in `docs/contract-change-log.md` (CC-004) or name the alternative.
- **Build impact:** None for other work; the seam test "9 pay change reruns" is demonstrated against the implemented behavior.
- **Contract impact:** Possible contract change (frozen `RERUN_ON_CHANGE.step9_pay_change`); it is NOT edited in this build.
- **After resolution:** `member3-integration.test.mjs` E1/E7 change tests, `m2-steps.test.mjs`, `contracts.test.mjs`.

## CMIR-M3-07 — One cost catalog, two files
- **From:** Member 3 / Step 7 (KB-COST-v2)
- **To:** Member 2 (KB-COST custodian for channel fees)
- **Need:** Decide whether Step 5/C5 moves to `KB-COST-v2`. Today the channel catalog in v2 is an unchanged copy of v1 and Step 5 still reads v1.
- **Why:** Two copies of channel fees can drift. Step 7 only adds the `planning` section.
- **Build impact:** None now (copies are identical); a fee change in either file without the other would diverge.
- **Contract impact:** KB versioning only.
- **After resolution:** `m2-steps.test.mjs` (C5), `member3-integration.test.mjs` (C7 = C5 + ...).

