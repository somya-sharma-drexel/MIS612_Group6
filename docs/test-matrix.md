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
