# Handoff C — Member 3 integration candidate

**Date** 2026-11-24  
**Base** `MIS612_Group6-m2-steps-2-5.zip` / Handoff B  
**Contract** Master Specification v1.0 and frozen Core Contract v1.1  
**Verification** [GitHub Actions](https://github.com/somya-sharma-drexel/MIS612_Group6/actions/runs/45758508345), Node 24.22.3, Mock provider. `npm test` from `app/` reported 131 tests, 128 passed, 0 failed, 0 skipped, and 3 TODO.

## Steps 6–9

| Step | Behavior verified in the integrated application |
|---|---|
| **6 · Interview Designer** | Validates Step 3 skill coverage, stage links, proposed interview formats and rubric anchors 1–5. A Step 4 result escalated with E5/E6 supplies provisional context while the flags remain open. Explicit evidence references must exist. Stage durations are stored as `{value, ref}`. External interview citations require an approved interview source policy; an ungoverned source is dropped and logged, never used. |
| **7 · Planner** | Reads current C5 from the register. Computes C6 (UTC run creation date plus configured phase durations, with phase boundaries and weekly timeline), C8 (recruiter hours with per-hire multipliers) and C7 (C5 + C8 × hourly rate + configured per-hire cost items). Checks configuration before the model call, validates phase evidence, and attaches passing cost sources to benchmarks. Carries two scenarios on E1 and raises E7 if the forecast is late. |
| **8 · Red-Team Critic** | Receives accepted outputs, source records, calculations, the latest posting review and open escalations. An approval with a failed check is schema-invalid. Handback sends one target its feedback, invalidates affected current results, and retains prior attempts. A third or later handback to the same step raises E8 and stops at the checkpoint. Approval goes to `awaiting_human`. |
| **9 · Human Checkpoint** | Session role and a reason are required. E1 requires both assigned roles. A role may revise its own decision while the escalation is open (the latest decision per role counts), so disagreement is never a deadlock; an exact repeat is refused. Authorized budget edits restart at Step 2 because C4 uses the edited request budget. Date edits rerun Steps 7–8. The old flag stays open until recalculation commits; a recurring condition raises a new flag. Reject blocks sign-off while the run remains at Step 9. Run Owner sign-off persists a zero-model Step 9 result and advances to the Step 10 seam. |
| **K3 review** | Compliance Reviewer or Run Owner may confirm the stop or dismiss a false positive with a reason. Confirm keeps `killed`. Intake dismissal runs deterministic validation without a model call. For generated output (Steps 6–8), the flagged output is discarded and dismissal permits a fresh attempt. |

The frozen `app/contracts/` files and Member 2 Steps 2–5 match Handoff B. The shared orchestrator supplies the effective normalized request, routes handbacks, and starts a new Step 4 revision cycle when the earlier review was invalidated. The published M2 `KB-COST-v1` remains the basis for C5. See DEC-30–38, the open contract question CC-004 (budget-change rerun start) and the M3 responses in [shared decisions](docs/decisions.md) and [cross-member requests](docs/CROSS_MEMBER_REQUESTS.md).

## Run the acceptance suite

From `app/` on Node 24:

```sh
npm test
npm start
```

To run the test script without npm:

```sh
node --test --test-concurrency=1 'tests/**/*.test.mjs'
```

Run T1 in Mock mode through Step 8. The default Mock Step 4 raises E5 because the fixture performs no official legal research. As Compliance Reviewer, decide E5 with a reason. As Run Owner, record final sign-off. The persisted result moves the run to `running`, `current_step: 10`. T2 exercises both E1 roles and two scenarios; T4 exercises the timeline escalation and date correction. See [test evidence](MEMBER3_TEST_EVIDENCE.md).

## Acceptance and remaining dependencies

- **Member 1:** Implement Step 10 and verify final assembly, summary-to-register equality, and the final trace. Confirm the E-code interface with legacy F# storage and reject/K3 semantics.
- **Member 1 + team:** Approve the provider adapters before live tests. This package uses fictional fixtures and the bundled labor-data snapshot fallback. Browser controls were syntax-checked and the backing HTTP routes were tested. Browser interaction and accessibility acceptance remain pending.
- **Team:** Confirm draft `KB-COST-v2`, `KB-INT-v1` and `KB-TEST-v2` before formal release. Member 2 and Compliance Reviewer need to version `KB-SRC` with an interview category before Step 6 can cite external evidence.
- **Team:** Master §14A.6 calls for reusing saved output on K3 dismissal. The candidate discards generated output that may contain person data and offers a fresh attempt. Approve that behavior or design a safe retention policy. The existing intake flow still persists the submitted request before its scope check, so demo runs must use fictional data.
- **Integration:** The Member 3 implementation is in [PR #2](https://github.com/somya-sharma-drexel/MIS612_Group6/pull/2) and is ready for cross-review.

See [Member 3 requests](MEMBER3_CROSS_MEMBER_REQUESTS.md) for proposed owner actions.

## Final revision notes

- Steps 6/7 numbers are traceable objects; Step 7 logs benchmark sources that fail SF-1..4 and still requires an approved source for every benchmark.
- Human Checkpoint shows the `KB-GLOSS-v1` explanation inline and the latest decision per role; Steps 6-8 have readable summaries. Hover/focus/tap tooltips for codes elsewhere in the UI are NOT implemented (Section 14A.7 remains partly open).
- Open for the team: CC-004 (budget-change rerun), KB approvals (`KB-COST-v2`, `KB-INT-v1`, `KB-TEST-v2`), KB-SRC `interview` category, Step 10, live provider adapters. See `MEMBER3_CROSS_MEMBER_REQUESTS.md` (CMIR-M3-01..07).

## Code layout (one folder per step, same convention as Member 1 and Member 2)

| Folder (`app/server/steps/`) | Contents |
|---|---|
| `step6/` | `index.mjs` (Interview Designer, `validateInterview`), `mock.mjs` |
| `step7/` | `index.mjs` (Planner, `validatePlanner`), `calc.mjs` (C6-C8 and E7, pure code), `mock.mjs` |
| `step8/` | `index.mjs` (Red-Team Critic, `validateCritic`), `mock.mjs` |
| `step9/` | `index.mjs` (Human Checkpoint policy: role routing, reasons, change validation, sign-off, rerun sets; no model call) |
| `m3common/` | `helpers.mjs` (shared validators, numeric/ref helpers, scope screen, `required`, `agentDef`), analogous to `m2common/` |

Wiring: `server/bootstrap.mjs` registers Steps 6-8 under the `M3` block; the orchestrator imports the Step 9 policy from `steps/step9/index.mjs`. The earlier single `member3/` folder no longer exists.
