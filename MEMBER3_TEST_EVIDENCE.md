# Handoff C test evidence

The final revision was verified on November 25, 2026, using Node.js **24.22.3** and the **Mock provider** in [GitHub Actions](https://github.com/somya-sharma-drexel/MIS612_Group6/actions/runs/45758508345). The suite starts the application on loopback and uses temporary SQLite databases.

```sh
cd app
npm test
```

| Snapshot | Total | Pass | Fail | Skipped | TODO |
|---|---:|---:|---:|---:|---:|
| Original Handoff B ZIP | 111 | 102 | 0 | 1 | 8 |
| Original Member 3 integrated ZIP | 126 | 117 | 0 | 1 | 8 |
| Corrected Member 3 candidate (Node 24 log) | 127 | 123 | 0 | 1 | 3 |
| Final revision (Node 22.23.5, `--experimental-sqlite`) | 131 | 127 | 0 | 1 | 3 |
| **Final revision (Node 24.22.3, GitHub Actions)** | **131** | **128** | **0** | **0** | **3** |

The corrected suite retires five historical Handoff A TODO placeholders now covered by running tests. The remaining TODO entries cover the full Step 10 path, final assembly/trace equality and live providers. The repository-hygiene test also ran in GitHub Actions, where Git was available. The ZIP ships without the optional local OEWS database.

## Findings reproduced before the repair

| Scenario | Original integrated ZIP | Corrected result |
|---|---|---|
| T1 Interview Designer, current C5 and critic handback | Clean Step 6, deterministic C6–C8, and handback on the integrated ZIP already passed. | The defects found in the Handoff A based preparation package (Step 6 validation, Step 7 access to C5/KB-COST, send-back commit) do not exist in the integrated build. C6 has weekly entries; E8 and the feedback passed to the target are asserted. |
| E6 from three Step 4 revisions | Mock Step 4 produced valid sourced fixes on three consecutive reviews. The orchestrator reached Step 6 and failed with `INTERNAL_ERROR` because the escalated posting still had verdict `revise`. | Step 6 passes with provisional skill input. E6 remains open at Step 9. |
| E1 budget change | The request showed a new minimum of 83,000 after both approvals, while the rerun persisted 56,000 in Step 3 (observed assertion failure). | The locked Step 3 minimum is 83,000 and the recalculated E1 condition is clear. |
| Critic approves with a failed check | The candidate persisted approval; the new test failed because no schema rejection occurred. | Three schema-invalid attempts and a failed Step 8. No bad approval persists. |
| G4/K3 review | Baseline coverage stopped at K3. During verification, the new HTTP test exposed that the shared visibility policy needed to route stopped runs to Compliance Reviewer. | An unrelated viewer receives 404. Compliance can confirm or dismiss with a reason. Confirmation is final for the run, and intake dismissal makes zero model calls. |

## Other verified paths

- T2 and E1, including the two-scenario requirement, two-role decisions and E-code sign-off output. Step 9 never calls a model.
- T4 and E7, including a corrected date sent through the Planner, and flag clearance only after recalculation. The Interview Designer is reused for a date-only edit.
- Step 7 malformed fraction, technical retry limit and absence of C6–C8 records for a failed calculation.
- E8 audit entry, target feedback and Run Owner correction authorization.
- Reject reason, session role checks, flag preservation and final sign-off block.
- Planning language with the title “Candidate Experience Survey” passes Step 6. A named candidate stops it and the flagged generated text is discarded. Authorized dismissal restarts the interrupted step.
- M2 Steps 2–5 and frozen contract sources were compared directly with Handoff B. The final suite includes the Handoff B regression checks.

The HTTP tests exercise route authorization and persistence. Live providers, browser accessibility and the final assembled Step 10 package remain unverified. See [Handoff C](HANDOFF_C.md).

## Added in the final revision (4 new tests, 1 updated)

| Change | Evidence |
|---|---|
| Reviewers who disagree on E1 can revise; identical repeat refused with no duplicate row; the old "conflict" test now asserts convergence | `member3-integration.test.mjs` tests 7 and 15 |
| Steps 6/7 numbers persisted as `{value, ref}`; plain model numbers wrapped by code; unknown ref fails the step | test 16 |
| Step 6 drops an ungoverned source (logged in `dropped_sources`), no S id registered | test 17 |
| Step 7 benchmark: approved source gets an S id and a traced value, failing source is logged, benchmark without an approved source fails | test 18 |

Mutation check: undoing the number wrapping, the dropped-source logging, or the revisable-decision rule in a scratch copy makes tests 7, 15, 16 and 18 fail, so the new tests are not vacuous.
UI: `public/app.js` was syntax-checked and its new functions (Steps 6-8 summaries, Human Checkpoint) were rendered in a DOM stub; this is not a real browser and no accessibility technology was used.

## Layout change (one folder per step)
Member 3 code was split into `step6/`, `step7/`, `step8/`, `step9/` and `m3common/` to match Steps 1-5. No behavior changed: the suite gives the same result before and after (tests 131 | pass 127 | fail 0 | skipped 1 | todo 3 on Node 22.23.5). `tests/architecture.test.mjs` now lists the new folders.
