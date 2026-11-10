# Handoff A Report: Member 1 -> Member 2

Spec: Master Specification v1.0, Core Contract v1.1 (FROZEN). Gate (Sections 16.2 / 21.14): *Request -> Step 1 -> validated
request -> persisted run, with shared logging/registers and execution interfaces working; Member 2 accepts the working
integrated application.*

**Status: READY FOR MEMBER 2 ACCEPTANCE.** Every Member 1 criterion is demonstrated (below). The gate itself is only passed
when Member 2 accepts; until then the Git tag is `handoff-a-candidate`. When Member 2 accepts, tag the same commit `handoff-a`.

## Git reference

- Branch: `main` (single accepted line; Member 2 works on `m2/steps-2-5`).
- Tags: `contract-v1.1` and `handoff-a-candidate` on the Handoff A commit. Get the exact hash with `git rev-parse handoff-a-candidate`.

## Completed requirements

- Repo/server/UI foundation, zero external packages, no build step (Node 24 `node:http`, `node:sqlite`, `node:test`).
- Core Contract v1.1 as code: IDs, enums, KB-REQ-v1 request, agent-call envelope (21.3), numeric `{value, ref}` + K1 trace algorithm,
  eight persistence entities, C1-C8 / E1-E8 / K1-K4 registries, Step 1-10 output keys, dependency/rerun data, run state machine.
- Shared persistence: 8 frozen entities + support tables; append-only history enforced by DB triggers; atomic commits.
- Orchestrator foundation: one invoke/validate/persist wrapper for all later steps; step lock; idempotency; retries (2x) with
  per-attempt history; usage/cost accounting incl. failed attempts; K1/K2/K3/K4 hooks; manual retry.
- Mock provider (default, no key) + provider-neutral adapter boundary; real adapters are labelled unimplemented/unverified.
- Logging (redacted), source/calculation/flag registers (validated, orchestrator-only writes).
- Auth: seeded personas, salted scrypt hashes, server-side sessions (HttpOnly, SameSite=Strict), session-derived roles,
  server-side run visibility, first-run password setup (loopback only), memory-only provider keys.
- KB: read-only deep-frozen loader, viewer, `KB-REQ-v1`, `KB-TEST-v1` (draft values, see DEC-04), `KB-AGT-01-v1`.
- Step 1: required-field + type validation from KB-REQ-v1, `START_DATE_SOON` flag, return/correction flow with preserved history,
  K3 candidate-person screen before any model call, plain-English prefill (deterministic, never auto-submits).
- UI: Home, sign-in (+ provider settings), New Request (guided form, review-before-submit, test-case loader), correction form with
  highlighted problem fields, Run Tracker (10 ordered cards, status in words, JSON details), Run Log & Cost, Past Runs, Knowledge Base,
  advisory banner on every page.

## Files / components

`app/contracts/*` (11 files), `app/server/{http,auth,config,db,orchestrator,providers,registers,logging,kb,steps/step1}`,
`app/kb/*.json`, `app/public/{index.html,app.js,styles.css}`, `app/tests/*.test.mjs` (11 files), `docs/*`, `README.md`, `SETUP.md`,
`.env.example`, `.gitignore`, `.gitattributes`. Repository structure is described in `README.md`.

## Database / persistence status

`runs, step_results, log_entries, sources, calculations, flags, decisions, human_edits` (frozen columns present, verified by test) plus
`step_current, step_locks, idempotency_keys, users, sessions, app_settings, intake_extractions`. Populated now: runs, step_results,
log_entries, flags (START_DATE_SOON, K-codes), users/sessions, intake_extractions. Empty until later blocks: sources (M2), calculations
(M2/M3), decisions/human_edits (M3). Runtime DB: `app/data/hpg.db` (gitignored).

## Core Contract implementation status

Implemented and tested. **No frozen interface was changed.** Two specification conflicts were found and logged, not resolved:
**CC-001** (two different envelopes, 21.3 vs Appendix B; 21.3 implemented) and **CC-002** (`closed` state in 6.1 is not in the enum; enum wins).
See `docs/contract-change-log.md`.

## Step 1 status

Complete per Section 21.4 (output `{status, missing_fields[], flags[{code,message}], validated_request}`).
Never invokes or simulates Step 2: no Step 2 handler, mock responder or result exists; `advance` returns `409 STEP_NOT_IMPLEMENTED`.

## Automated test results (`cd app && npm test`)

```
tests 98 | pass 86 | fail 0 | cancelled 0 | skipped 0 | todo 12
```

- **PASS:** contracts, persistence, state transitions, Step 1 success, Step 1 return/correction, prohibited candidate scope, logging/audit,
  authorization/visibility, idempotency/concurrency/retries, K1/K2/K4 mechanics, KB read-only (G5), secrets handling, Mock mode, architecture
  guardrails, Handoff A acceptance.
- **BLOCKED BY LATER BLOCK (12 `todo`, not passes):** T1 full plan, T2, T3, T4-E7, G1, G2 end-to-end, G3, seam 1->2 with a real Step 2, rerun
  executor; **NOT YET APPLICABLE:** G4 K3 review UX, Step 10, live providers. Details: `docs/test-matrix.md`.
- Canonical Step 1 outcomes for T1-T5 and G4 PASS (T1 pass; T2/T3 pass Step 1; T4 passes with `START_DATE_SOON`; T5 returned with Step 2 not run;
  G4 K3 stop with zero model calls).
- Clean-clone check: a fresh `git clone` of `main` into an empty folder ran `npm test` with the identical result (98 / 86 pass / 0 fail / 12 todo); only `.env.example` and `app/data/.gitkeep` match any data/env pattern among tracked files.

## Manual acceptance checks (built-in Chromium pane, Mock mode, 2026-11-09)

First-run password setup (loopback) -> sign in as `hiring_manager` -> load T5 -> review -> Run Step 1: run `R-0001` **returned**, missing
`location, budget_min, budget_max`, Steps 2-10 `waiting` -> **Edit request**: problem fields highlighted with messages -> corrected -> **passed**
(attempts 2, history preserved) -> T4 via API: `START_DATE_SOON` open flag shown on tracker -> G4: run **killed**, K3 banner, 0 tokens -> Run log &
cost page: totals equal the sum of stored attempts -> Knowledge Base page: 3 artifacts, no edit controls -> no console errors.
Not exercised manually: keyboard-only walkthrough with assistive technology, print, mobile layout beyond the pane's narrow width.

## Known limitations

- Real Anthropic/OpenAI adapters are **not implemented**; live-provider behavior is **UNVERIFIED**. No provider prices shipped (O4 CONFIGURABLE).
- `KB-TEST-v1` values are draft and need team approval; T2 budget needs calibration to the real BLS p50 (DEC-04).
- K3 scope screen is a conservative heuristic (false positives/negatives possible); it stops for human review, it is not a verdict.
- Demo view not implemented (optional). No `closed` state (CC-002). Non-loopback gating is unit-tested via a hook, not over a real network.
- Rerun/invalidation **executor** (only the data is present), `revision` increments, Step 9 mechanics, K1/K4 recovery UX: later blocks.
- Mock invalid-JSON path retries the call; the staged local-repair / cheap-correction calls from 14A.4/14A.6 are Step-2/final-block concerns.

## OPEN / CONFIGURABLE decisions still outstanding

D1 repo/deployment owner, D2 provider key ownership/payment (needed only for live calls), D3 professor confirmation, D4 20% human-writing cap
(`human_edits` retained either way), D5 demo roles/locations, D6 final audience/access policy, D8 member-name mapping. O1 approved domains,
O2 KB-COST constants, O4 model/price config are Member 2/3/final items. O3 is RESOLVED (500,000, implemented as default config).
Team CONFIRM items: DEC-02, 03, 04, 06, 07, 10, 11 in `docs/decisions.md`.

## Deviations from the reference implementation

None from the reference stack in 14A.1. Additions: `step_current` pointer table and append-only triggers (DEC-07), per-persona salts, `idempotency_keys`.

## Environment / commands for Member 2

```bash
git clone <repo-url> hpg && cd hpg/app
npm test        # expect: fail 0 (12 todo = blocked/not-applicable, not passes)
npm start       # http://127.0.0.1:3000 (set HPG_DEMO_PASSWORD or use first-run setup)
```
Node 24.x required. Full setup in `SETUP.md`.

## What Member 2 must not modify (without a contract-change entry)

`app/contracts/**`; frozen columns/triggers in `app/server/db/schema.mjs`; run/step enums and state transitions; `KB-REQ-v1`; the Step 1 output shape;
KB-TEST fixture ids T1-T5/G1-G5; the append-only/persistence rules; `server/orchestrator` semantics (extend narrowly, add tests, report in handoff).
Do not touch Step 1 behavior except to fix a defect with a test.

## Interfaces Member 2 should consume

`registerStep`, `ctx.upstream/callModel/kb/kill`, `providers.mock.registerResponder`, register payloads (`sources`, `calculations`, `flags_raised`),
`RERUN_ON_CHANGE`, `ESCALATIONS`, `CALCULATIONS`, `store` read methods via the log/run APIs. Walkthrough: `docs/member-notes.md`.

## Unresolved cross-member requests

1. **Team decision on CC-001 and CC-002** (blocking only if the team wants Appendix B's envelope; CC-002 blocks Member 3's human-reject work).
2. **Member 2 -> approve or correct `KB-TEST-v1` draft values; calibrate T2** against BLS p50 once Step 2 exists (Cross-Member Information Request:
   needed from Member 2; blocks only T2 end-to-end; does not affect Core Contract v1.1; rerun `kb.test.mjs`, `step1.test.mjs`, T2 flow).
3. **Team CONFIRM** of DEC-02/03/06/07/10/11.
