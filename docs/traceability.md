# Requirements traceability (Handoff A)

| Spec section | Requirement | Implemented in | Verified by |
|---|---|---|---|
| 4.2, 24.7 | One step per call; agents never call agents; only orchestrator writes state; schema-validated before persistence | `server/orchestrator/index.mjs`, `bootstrap.mjs` | `architecture.test.mjs`, `orchestration.test.mjs` |
| 6.1-6.3, 21.1 | Run/step states and transitions | `contracts/enums.mjs`, `transitions.mjs`; orchestrator guards | `contracts.test.mjs` (exhaustive matrix), `step1.test.mjs` |
| 8.1, 21.1 | Identifier namespace | `contracts/ids.mjs` | `contracts.test.mjs` |
| 8.2, 12.1, 21.5 | Numeric `{value, ref}` + trace algorithm | `contracts/numeric.mjs`, K1 in orchestrator | `contracts.test.mjs`, `orchestration.test.mjs` (K1) |
| 8.3, 21.9, 24.4 | Eight logical entities, append history | `server/db/schema.mjs`, `store.mjs` | `persistence.test.mjs`, `contracts.test.mjs` |
| 8.4 | Registers, UTC timestamps, error `{code,message}` | `registers/`, `contracts/ids.mjs utcNow`, `http/app.mjs` | `persistence.test.mjs`, `auth.test.mjs` |
| 9, 24.5 | KB read-only, versioned | `server/kb/loader.mjs` (frozen, no write path) | `kb.test.mjs` |
| 11, 21.6-21.8 | C1-C8, E1-E8, K1-K4 registries | `contracts/registries.mjs`; K1/K2/K3/K4 hooks | `contracts.test.mjs`, `orchestration.test.mjs`, `scope.test.mjs` |
| 12 | Logging, usage, cost | `server/logging/`, `orchestrator`, `pricing.mjs` | `orchestration.test.mjs`, `security.test.mjs` |
| 13 | UI: Home, New Request, Run Tracker, Log & Cost, Past Runs, KB | `app/public/` | Manual acceptance (HANDOFF_A.md) + `architecture.test.mjs` |
| 14, 24.6 | Secrets server-side; no key logged/returned | `config/`, `logging/redact.mjs`, `providers/` | `security.test.mjs` |
| 14 | Idempotency, concurrency, retries | orchestrator lock + `idempotency_keys` | `orchestration.test.mjs` |
| 14A.1 | Node 24, zero packages, node:sqlite/http/test | whole repo | `architecture.test.mjs` |
| 14A.2 | Personas, hashed passwords, server sessions, visibility | `server/auth/`, `store.canView` | `auth.test.mjs` |
| 14A.3 | Guided form, review-before-submit, prefill, scope screen, returned form reopens highlighted | `public/app.js`, `steps/step1/extract.mjs`, `scope.mjs` | `scope.test.mjs`, manual |
| 14A.6 | Retry order, no-credit stop, usage on failure, K4 | orchestrator | `orchestration.test.mjs` |
| 14A.8 | Verified vs unverified | `docs/test-matrix.md`, provider adapters implemented and labelled `verified:false` | `security.test.mjs`, `providers.test.mjs`, `providers-integration.test.mjs` |
| 15.4, 21.12-21.15 | Immutable interfaces, handoff evidence | `contracts/`, `HANDOFF_A.md`, `docs/` | review |
| 7, 21.2, 21.4, FR-01, FR-03 | Step 1 intake, return, flags | `server/steps/step1/` | `step1.test.mjs`, `handoff-a.test.mjs` |
| 17.1 T1-T5, 17.2 G1-G5 | Canonical fixtures | `app/kb/KB-TEST-v1.json` | `kb.test.mjs`, `step1.test.mjs`, `handoff-a.test.mjs` |
| 16.2, 21.14 | Handoff A gate | all of the above | `handoff-a.test.mjs` + manual |

## Final block additions

| Spec section | Requirement | Implemented in | Verified by |
|---|---|---|---|
| 7, 21.4 (Step 10), FR-12 | Final plan rendered from stored approved data; summary numbers equal stored values | `server/steps/step10/` (figures, assemble, index), `ctx.packageData()` | `final-package.test.mjs`, `regression.test.mjs` |
| 6.1, 6.3, 16.5 | Step 10 only after required decisions and sign-off; run becomes `completed` | `step10Precheck`, `commitSuccess`, CC-005 transition | `final-package.test.mjs`, `contracts.test.mjs` |
| 8.2, 12.1, 21.5 | Numeric trace over the package (K1) | `traceCheck` in the orchestrator commit | `final-package.test.mjs`, `regression.test.mjs` |
| 13, 14A.7 | Final Package page, readable, refs behind a toggle, print/copy; PDF/print output | `public/app.js viewPackage`, `server/export/` | `final-package.test.mjs`, manual |
| 14A.6, 21.8 | K1 restart and K4 continuation by the Run Owner; valid finished output retained; K2 terminal | `restartAfterKill`, `continueAfterCap`, `enforceCapAfterStep`, `run_cap_overrides` | `recovery.test.mjs` |
| 14A.2 | Server-side visibility incl. Run Owner after sign-off | `store.canView` | `final-package.test.mjs` |
| 17.3 | Token/cost totals equal the sum of persisted usage; duplicate requests do not duplicate state | `usageLedger`, step lock | `final-package.test.mjs`, `regression.test.mjs` |
| 16.5, 17.1, 17.2 | Final integration: T1-T5 and G1-G5 end to end | - | `regression.test.mjs` |
| 16.7, 17.3, 21.9 | Stored demo/fallback runs that can be handed between members without breaking append-only history or the package integrity check | `server/demo/state.mjs`, `tools/demo-state.mjs`, `demo/README.md` | `demo-state.test.mjs` |
