# Final Integration Report: Member 1 (Step 10 and final integration)

Spec: Master Specification v1.0, Core Contract v1.1 (FROZEN, plus the pending CC-005 note below). Gate (Sections 16.5 / 21.14):
*Step 10 added and shared recovery/integration wiring complete; at least one approved end-to-end package generated from accepted stored
outputs with correct traceability, token/cost totals and no numeric drift.*

**Status: READY FOR TEAM ACCEPTANCE.** The Member 1 criteria are demonstrated below. The gate is passed only when the team accepts it
(Jessica verifies numbers/sources, Fia verifies human governance, Somya verifies end-to-end state, persistence, recovery and package assembly).
Branch: `m1/step-10-final` (built on `main` at Handoff C, `321be95`). After acceptance: fast-forward `main` and tag `final-integration`.

## Completed requirements

- **Step 10 Package Assembler** (`app/server/steps/step10/`): renders the final plan, a one-page summary and a run summary from accepted stored
  outputs, the persisted decisions, the audit log and the usage ledger. Six numbered sections (market pay, job posting, sourcing, interview plan,
  timeline and cost, human decisions and sign-off). Frozen output keys. No web search.
- **No numeric drift by construction:** every number is a traced *figure* (28 on T2) resolved from storage; code recomputes every figure and
  rejects any mismatch. The one-page summary is a placeholder template: the model may not type a number, code fills the figures and re-scans
  the rendered text. The package is re-verified on every read; the PDF is refused if stored data changed after assembly.
- **Preconditions:** Step 10 refuses (`409`, no tokens, no result) without Run Owner sign-off, after a rejection, with any open governed
  escalation, or without critic approval.
- **Final Package page** (`#/runs/:id/package`): approval strip, integrity strip, summary cards, one-page summary, six sections, run summary,
  appendix and internal references behind **Show sources and calculations**, **Print**, **Copy posting**, **Download PDF**, advisory banner.
- **PDF export** (team asked for PDF instead of Word): zero-dependency server-side writer from the same block model as the screen.
- **K1/K4 recovery** (14A.6): Run Owner restarts a K1 stop from the stopped step or earlier, with a reason; Run Owner continues a K4 stop with a
  logged per-run cap up to 750,000 (`HPG_TOKEN_CAP_MAX`); a valid finished step is retained when it crosses the cap; K2 is terminal. Recovery panel in
  the run page.
- **Visibility fix:** the Run Owner and any role that decided or acted keeps access after sign-off and during recovery (was 404 at Handoff C).
- **Demo readiness:** `node tools/seed-demo-runs.mjs` builds completed T1, T2, T3 demo runs through the real orchestrator.
- **Full regression:** T1-T5 and G1-G5 end to end through the real application (`tests/regression.test.mjs`), including a Step 9 budget change and a
  Step 9 date change that produce corrected packages.

## Files / components added or changed

Added: `app/server/steps/step10/{index,figures,assemble,format}.mjs`, `app/server/export/{pdf,package-pdf}.mjs`, `app/kb/KB-AGT-10-v1.json`,
`app/tools/seed-demo-runs.mjs`, `app/tests/{final-flow,final-package,recovery,regression}.*`.
Changed (shared platform, small and tested): `orchestrator/index.mjs` (precheck hook, effective cap, post-step K4, packageData/verifyPackage,
restartAfterKill/continueAfterCap), `db/schema.mjs` (migration 2: `run_cap_overrides`), `db/store.mjs` (visibility, cap helpers),
`http/app.mjs` (package, PDF, restart, continue routes; raw download support), `bootstrap.mjs` (block `M1F`), `config/index.mjs` (`tokenCapMax`),
`public/{app.js,styles.css}`, `contracts/transitions.mjs` (**CC-005**, see below), docs.
Not touched: `app/contracts/` other than the one transition; Steps 1-9 behavior; frozen persistence columns/triggers; KB-REQ-v1; fixture IDs.

## Contract status

- **No frozen field, enum, ID, calculation, escalation/kill semantic, persistence entity or dependency rule was changed.**
- **CC-005 (new, IMPLEMENTED, PENDING Jessica and Fia):** Section 6.1 defines `completed` but no state lists it as a next state. One additive transition
  `running -> completed` was added so Step 10 can complete a run. Recorded in `docs/contract-change-log.md` and `docs/CROSS_MEMBER_REQUESTS.md` (REQ-4).
- **CC-001, CC-002: RESOLVED** (all three voted A). **CC-004:** Somya and Fia approve amending the registry; **pending Jessica**. The frozen
  `RERUN_ON_CHANGE` is **not edited** until all three vote; Fia's Step 2 restart on a budget change keeps running as documented (DEC-32).
- Migration 2 adds the append-only support table `run_cap_overrides`; existing databases migrate on start (verified on a database created at Handoff A).

## Automated test results (`cd app && npm test`, Node 24)

```
tests 178 | pass 176 | fail 0 | cancelled 0 | skipped 0 | todo 2
```
- **PASS:** everything from Handoff A, B and C (unchanged), plus 31 new tests: Step 10 assembly and drift detection, summary rules, preconditions, concurrency and
  idempotency, authorization and visibility, PDF structure and text, K1/K2/K4 recovery, T1-T5, G1-G5, seams, demo seeder.
- **NOT YET APPLICABLE (2 `todo`, never counted as passes):** live Anthropic/OpenAI behavior; rendering the PDF in a real viewer and printing from a browser.
- Details per area: `docs/test-matrix.md`.

## Manual acceptance checks (built-in Chromium pane, Mock mode, 2026-11-26)

T2 run through the UI-driven flow: Steps 1-8, E1 decided by Hiring Manager and Compensation Reviewer, E5 by Compliance Reviewer, Run Owner sign-off ->
the Run Owner sees the run and an **Assemble final package** button -> run `completed`, Step 10 card shows the summary and "28 figures traced" ->
Final Package page: approval strip, integrity check passed, cards (budget $56,000 to $66,000, BLS median $82,930, -26.4%, projected start January 7, 2027,
cost per hire $1,150), references hidden by default and shown with the toggle, appendix shown with the toggle. K4 recovery panel (cap 3,000, ceiling 40,000):
no reason -> inline error; with a reason -> run resumed at the stopped step, token count unchanged. No console errors from the app code.
**Not verified:** the PDF in a viewer (the pane downloads PDFs), the print dialog, screen readers, mobile layout.

## Shared demo snapshot (added for recording the demo as three personas)

Three members play three personas on one run, in sequence, on their own machines. `npm run demo:export` writes `demo/state/demo-state.json` (run data only: no users,
sessions, settings or keys; row fingerprints and a run digest seal it); `npm run demo:import -- <file>` loads it into the local SQLite database. An existing run is
**continued** only if the local history is an exact prefix of the file, otherwise `DEMO_STATE_DIVERGED`; import is all-or-nothing and has `--dry-run`; export refuses anything
that looks like a key. Procedure, rules and the rehearsal checklist for the live providers: **demo/README.md**. Decisions DEC-60..66. Tests: `tests/demo-state.test.mjs` (Mock/in-memory).
**Not verified:** a hand-over with the live providers; do the rehearsal first.

## Known limitations and observations for the team

1. **Live providers are implemented but UNVERIFIED.** The Anthropic and OpenAI adapters exist (built-in fetch, no SDK) and are tested only against local fake vendors (DEC-51..59). Mock remains the default and all other evidence above is Mock-mode. Each person uses their own key locally (D2 settled for live calls); OpenAI needs `HPG_OPENAI_MODEL`; Claude prices are unverified estimates.
2. **PDF and print** verified structurally and by text only (see above).
3. **Step 3 (Jessica) copies the internal `reason_for_hire` into the public posting** ("Role context: ..."). Raised as REQ-5; not changed by Member 1.
4. **T3 final posting still lists the locked biased preferred skills** (Step 3 may not edit locked skill sets; E6 sends it to a human). The package shows verdict
   "Revision requested" and the E6 decision, so it is never presented as clean. A human can still approve it; that is a governance choice, not a platform defect.
5. **Mock Step 4 always raises E5** (no live legal research), so every Mock run needs a Compliance Reviewer decision before sign-off.
6. **Draft policy files** (`KB-COMP/SRC/LANG/SYN/COST-v1`, `KB-COST-v2`, `KB-INT-v1`, `KB-TEST-v2`) are disclosed on every package as awaiting team approval (REQ-6). C3 (live BLS check) is absent without live access.
7. Planning dates are anchored on the run creation date (C6), so a rerun on another day shifts the timeline.
8. Demo view (optional) not built. Open decisions D1-D6 still stand (D8 resolved).

## Environment, commands, hand-in

```bash
git clone https://github.com/somya-sharma-drexel/MIS612_Group6.git hpg && cd hpg/app
git checkout m1/step-10-final      # until accepted and merged
npm test                           # expect: fail 0 (2 todo = not applicable)
node tools/seed-demo-runs.mjs      # optional: three stored demo runs
npm start                          # http://127.0.0.1:3000
```
Node 24.x. Full setup in `SETUP.md`.

## What the team still has to do (T+12 onward)

- **Jessica:** vote CC-005 and CC-004; verify numbers/sources/posting/compliance/sourcing fidelity in the package; look at REQ-5.
- **Fia:** vote CC-005; verify interview/planning/critic/human-governance fidelity; confirm the visibility change suits Step 9.
- **All:** run T1-T5 and G1-G5 from a clean clone, approve or correct the draft KB files, then Feature Freeze. After freeze only failed tests, security or data-integrity defects, and submission blockers.
- **Somya (after Fia's handover):** the 2-5 page document the professor asked for.
