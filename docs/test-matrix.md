# Test matrix at Handoff A

Vocabulary: **PASS** (executed, green) / **FAIL** / **BLOCKED BY LATER BLOCK** (declared `todo` in the suite, never a pass) /
**NOT YET APPLICABLE**. Run: `cd app && npm test`. `todo` entries in the output are not passes.

| Area | Status | Where |
|---|---|---|
| Contracts/schemas/enums/IDs/registries/envelope/numeric trace/state machine | PASS | `contracts.test.mjs` |
| Persistence: frozen columns, append-only history, flag-clear rules, rollback | PASS | `persistence.test.mjs` |
| Step 1 success / return / invalid values / flags / correction history | PASS | `step1.test.mjs` |
| Prohibited candidate-person scope (K3, G4 Step 1 portion), prefill screen, no upload routes | PASS | `scope.test.mjs` |
| Orchestrator: idempotency, concurrency, retries, usage, K1/K2/K4, shared wrapper, audit fields | PASS | `orchestration.test.mjs` |
| Auth + server-side authorization/visibility, CSRF/transport hygiene, static hardening | PASS | `auth.test.mjs` |
| KB read-only (G5), loader validation, fixtures | PASS | `kb.test.mjs` |
| Secrets never logged/returned/persisted; Mock mode without key; adapters unimplemented | PASS | `security.test.mjs` |
| Architecture: zero packages, no persistence imports in steps/providers, repo hygiene | PASS | `architecture.test.mjs` |
| Handoff A acceptance flow | PASS | `handoff-a.test.mjs` |
| UI manual acceptance (Chromium pane) | PASS (manual, see HANDOFF_A.md) | - |
| T1 full plan / T2 / T3 / T4 E7 / G1 / G2 end-to-end / G3 / seams 1->2 onwards / rerun executor | BLOCKED BY LATER BLOCK | `handoff-a.test.mjs` (todo) |
| G4 K3 human-review UX; Step 10 assembly | NOT YET APPLICABLE | `handoff-a.test.mjs` (todo) |
| Live provider (Anthropic/OpenAI), real-browser print/accessibility technology, remote deployment gating over a real network | NOT VERIFIED (UNVERIFIED per 14A.8) | - |

## Update at Handoff B (Member 2)

Run: `cd app && npm test` -> tests 111 | pass 103 | fail 0 | todo 8.

| Area | Status | Where |
|---|---|---|
| C1-C5 math, source fitness SF-1..4, occupation match | PASS | `m2-steps.test.mjs` |
| T1 Steps 1-5 (E5 only in Mock) | PASS | `m2-steps.test.mjs` |
| T2 E1 from C4 (calibrated, KB-TEST-v2) | PASS | `m2-steps.test.mjs` |
| T3 3<->4 loop, E6 at third failed review | PASS | `m2-steps.test.mjs` |
| G1 locked pay, G3 aggregator rejected, E4, E5, bad SOC, TITLE_NOT_MATCHED, Step 5 rejects | PASS | `m2-steps.test.mjs` |
| Seam 1->2, G2 groundwork (flag persists), real BLS snapshot values | PASS | `m2-steps.test.mjs` |
| T1 full 10-step plan, T4-E7, G2 end-to-end, rerun executor, G4 UX, Step 10 | BLOCKED BY LATER BLOCK | `handoff-a.test.mjs` (todo) |
| Real search/compliance adapters, live BLS API (C3 live) | NOT VERIFIED (14A.8) | - |

## Update at Handoff C (Member 3)

Run: `cd app && npm test` -> tests 131 | pass 127 | fail 0 | skipped 1 | todo 3 (Node 22.23.5 with `--experimental-sqlite`; Node 24 run pending).
The older "BLOCKED BY LATER BLOCK" rows for T2, T4-E7, G2, G4 UX, Step 9 reruns and the rerun executor above are now covered by running tests.

| Area | Status | Where |
|---|---|---|
| T1 Steps 1-8 to the Human Checkpoint; C6-C8 persisted and traced | PASS | `member3-integration.test.mjs` |
| T2 E1 (both roles, two scenarios); budget change reruns from Step 2; reviewers who disagree can revise | PASS | `member3-integration.test.mjs` |
| T4 E7 and a start-date change rerunning only Steps 7-8 | PASS | `member3-integration.test.mjs` |
| Critic send-back (reruns dependents, keeps Step 6), third send-back -> E8 -> Run Owner | PASS | `member3-integration.test.mjs` |
| E6 reaches the checkpoint; critic cannot approve with a failed check; reject blocks Step 10 | PASS | `member3-integration.test.mjs` |
| G4/K3 review (confirm/dismiss, role routing) and survey-title false positive | PASS | `member3-integration.test.mjs` |
| Numbers stored as `{value, ref}` for Steps 6/7; unknown refs fail | PASS | `member3-integration.test.mjs` |
| Step 6 drops ungoverned sources (logged); Step 7 benchmark sources use SF-1..4 and are logged when dropped | PASS | `member3-integration.test.mjs` |
| Pure C6-C8 / E7 / validators / Step 9 policy | PASS | `member3.test.mjs` |
| Step 9 -> Step 10, final trace and summary-number equality | BLOCKED BY LATER BLOCK | `handoff-a.test.mjs` (todo) |
| Live provider, browser interaction/accessibility (hover/focus/tap tooltips), print path | NOT VERIFIED (14A.8) | - |
| UI render of the new Steps 6-8 summaries and checkpoint (DOM stub only, not a real browser) | PARTIAL | manual harness, see HANDOFF_C.md |


## Update at the Final Integration Gate (Member 1)

Run: `cd app && npm test` -> tests 161 | pass 159 | fail 0 | todo 2 (both NOT YET APPLICABLE). Mock provider only.

| Area | Status | Where |
|---|---|---|
| Step 10 assembly from stored data; six numbered sections; frozen output keys | PASS | `final-package.test.mjs` |
| Figures recomputed from storage, tamper and later-drift detection, K1 trace over the whole package | PASS | `final-package.test.mjs` |
| Summary placeholders: model cannot add any number; retries then recovery; usage reconciled | PASS | `final-package.test.mjs` |
| Step 10 refused without sign-off / with rejection / open escalation / critic not approved (no tokens, no result) | PASS | `final-package.test.mjs` |
| Duplicate and concurrent Step 10 requests; authorization; Run Owner visibility after sign-off | PASS | `final-package.test.mjs` |
| PDF export: structure, xref, stream lengths, text, ASCII, footer, 409 when stale; PDF writer units | PASS (structure/text verified) | `final-package.test.mjs` |
| K1 restart, K2 terminal, K3 not restartable, K4 continuation within the ceiling, K4 after a finished step, cap override append-only | PASS | `recovery.test.mjs` |
| T1, T2 (incl. Step 9 budget change), T3, T4 (incl. date change), T5 end to end | PASS | `regression.test.mjs` |
| G1, G2, G3, G4, G5 end to end | PASS | `regression.test.mjs` |
| Seam: all approved outputs -> Step 10 without numeric drift; flags, decisions, sources, tokens reconcile | PASS | `regression.test.mjs` |
| UI manual: first-run, Step 10 button, Final Package page (toggle, integrity strip), K4 recovery panel | PASS (manual, see HANDOFF_FINAL.md) | - |
| Live provider (Anthropic/OpenAI) behavior | NOT YET APPLICABLE / UNVERIFIED | - |
| PDF rendered in a real PDF viewer; print path in a real browser; screen readers | NOT YET APPLICABLE / UNVERIFIED | - |

## Update: real provider adapters (Member 1)

Run: `cd app && npm test` -> tests 178 | pass 176 | fail 0 | todo 2. All provider tests use local fake vendor servers; no test reaches the internet.

| Area | Status | Where |
|---|---|---|
| Adapter request shape (headers, model, KB instruction, data-only user message, no sampling params, tools only on Steps 2/4/5/6/7) for Anthropic and OpenAI | PASS (against fake vendors) | `providers.test.mjs` |
| Response parsing, JSON recovery, pause_turn resume, citations to source candidates, usage and cost accounting, refusal / cut-off / unparseable replies | PASS (against fake vendors) | `providers.test.mjs`, `providers-integration.test.mjs` |
| Error mapping (auth, credit/quota, rate limit, model, bad request, outage, timeout, dropped connection) and retry behaviour inside the orchestrator | PASS (against fake vendors) | both files |
| Full T2 run through the Anthropic adapter incl. Step 10, K4 cap on vendor usage numbers; OpenAI adapter inside the app | PASS (against fake vendors) | `providers-integration.test.mjs` |
| A key never reaches the database, logs, API responses, package or PDF; test apps cannot reach the internet | PASS | `security.test.mjs`, `providers-integration.test.mjs` |
| **Live Anthropic / OpenAI behaviour** (vendors accept the requests, web-search quality, real cost, latency) | **NOT YET APPLICABLE / UNVERIFIED** | needs a person's own key |

## Shared demo snapshot (`tests/demo-state.test.mjs`, Mock provider, in-memory/temp databases)

| Area | Status |
|---|---|
| Round trip into a fresh database: identical package data, verified package, visibility, PDF renders | PASS |
| Three-person sequence (A -> B -> C) and importing C's file back into A as a continuation; same file twice is a no-op | PASS |
| Divergence refused (different history, local copy ahead, different run with the same id) with nothing changed | PASS |
| Tampered / malformed files refused (value, row hash, digest, missing table, extra field, bad enums with forged seal, dangling pointer, duplicate run, unsupported format/contract/schema) | PASS |
| Keys refused at export (key-shaped text and configured secrets); clean runs still exportable with `--run` | PASS |
| Dry run changes nothing; all-or-nothing rollback on a late database rejection | PASS |
| Contents: run data only, deterministic, no users/sessions/settings/keys, no `seq` | PASS |
| CLI end to end on temp data dirs: seed, export, import, verify, re-import, tampered file, missing file, usage, empty database | PASS |
| Hand-over with the LIVE providers (their key, real cost, real output) | NOT YET APPLICABLE / UNVERIFIED: do the rehearsal in `demo/README.md` |
