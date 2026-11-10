# Handover: Member 1 -> Member 2 (Handoff A)

**From:** Member 1 / Somya (Platform, Entry & Final Integration) **To:** Member 2 / Jessica (Market, Posting & Sourcing, Steps 2-5). Next: Member 3 / Fia (Steps 6-9). Handoff A target: Thu Nov 12; Handoff B: Mon Nov 16.
Cross-member requests awaiting your answers: [CROSS_MEMBER_REQUESTS.md](CROSS_MEMBER_REQUESTS.md) (REQ-1 envelope/`closed` state, REQ-2 fixtures/T2 calibration, REQ-3 confirm defaults).
**Repo:** https://github.com/somya-sharma-drexel/MIS612_Group6 **Branch/tag:** `main` / `handoff-a-candidate` (commit `0e727fc`)
**Authority:** Master Specification v1.0; Core Contract v1.1 (FROZEN). If anything here conflicts with the spec, the spec wins.

Your job in one line: extend this working application through **Step 2 -> 3 <-> 4 -> 5** (Handoff B) without redesigning the foundation.
Your acceptance of this build is the Handoff A gate: run the checklist in section 2 before you change anything.

---

## 1. What you are receiving

A working app: **Request -> Step 1 Intake -> validated request -> persisted run**, with logging, registers, auth, a read-only knowledge base,
a Mock provider (no API key) and 98 automated tests.

| Done (Member 1) | Not done (yours / later) |
|---|---|
| Server, SPA UI, SQLite persistence, orchestrator wrapper, retries, locks, idempotency | **Steps 2, 3, 4, 5** and their prompts/KB (you) |
| Core Contract v1.1 as code, state machine, registries (C1-C8, E1-E8, K1-K4) | OEWS import utility + dataset (you) |
| Step 1 incl. return/correction and K3 candidate-person screen | Rerun/invalidation **executor**, Step 3<->4 revision loop (you, narrowly) |
| Source / calculation / flag registers (validated, orchestrator-only writes) | Steps 6-9 (Member 3), Step 10 + final integration (Member 1) |
| Auth (5 personas), run visibility, provider settings, KB viewer | Real Anthropic/OpenAI adapters (**not implemented, unverified**) |

## 2. Accept the build first (15 minutes)

```bash
git clone https://github.com/somya-sharma-drexel/MIS612_Group6.git hpg
cd hpg/app
npm test        # expect: tests 98 | pass 86 | fail 0 | todo 12
npm start       # http://127.0.0.1:3000
```
Needs **Node 24.x**. No `npm install`. Keep the clone path short on Windows and outside OneDrive if SQLite files misbehave.
Then in the browser: set the demo password on the first-run screen, sign in, **New Request -> load T1 -> Review -> Run Step 1** (run passes, waits at step 2);
load **T5** (Step 1 returns it, Step 2 never runs; use *Edit request* to correct it); load **G4** (run is stopped by K3). Check **Run log and cost** and **Knowledge Base**.

Acceptance checklist (Section 15.3, you are the Handoff A reviewer; confirm the foundation is sufficient to build Steps 2-5 **without redesign**):
- [ ] Tests green on your machine; app starts; T1/T4/T5/G4 behave as above
- [ ] You can read the validated request via `ctx.upstream(1)` and persist sources/calculations/flags through the shared path
- [ ] You can see how to add your KB artifacts and mock responders (section 4)
- [ ] You accept `docs/decisions.md` items, or list the ones you disagree with (section 7)
- [ ] Then tag the same commit: `git tag handoff-a handoff-a-candidate && git push origin handoff-a`

## 3. Read these, in this order

1. `HANDOFF_A.md` - full report, limitations, do-not-modify list
2. `docs/member-notes.md` - how to plug in a step (code sample)
3. `docs/decisions.md` - 19 implementation decisions (DEC-01..19)
4. `docs/contract-change-log.md` - CC-001/002 spec conflicts
5. `docs/test-matrix.md`, `docs/traceability.md`

## 4. The interfaces you build on (do not create parallel ones)

```js
// app/server/bootstrap.mjs : register your step here (one shared execution path)
orchestrator.registerStep({
  step: 2, agent: 'Market pay analyst', instructionKb: 'KB-AGT-02-v1',
  kbRefs: ['KB-COMP-v1', 'KB-SRC-v1', 'KB-BLS-v1'],
  validateOutput(output) { return []; },          // return string[] of errors; keys per Section 21.4
  async run(ctx) {
    const intake = ctx.upstream(1);                // accepted Step 1 output -> intake.validated_request
    const resp = await ctx.callModel({ request: intake.validated_request, inputs: { /* ... */ } });
    return { output: resp.output, sources: [], calculations: [], flags_raised: [], summary: '...' };
  },
});
providers.mock.registerResponder(2, (envelope) => ({ output: { /* deterministic Mock output */ } }));
```
- **Write path:** your step returns JSON; the orchestrator validates it and writes steps/sources/calculations/flags/usage/log atomically. Never import `server/db` from a step (a test enforces this).
- **Sources:** return records `{url, domain, page_date, retrieved_at, figure_or_quote, passed_tests:{domain,date,location_level,logged}, used_by_step}`; failing sources are dropped and reported; passing ones get stable `S#`.
- **Calculations:** return `{calc_id:'C1'..'C5', formula, inputs_refs[], result}`; numbers in outputs must be `{value, ref}` and the K1 trace check runs after every step.
- **Flags/escalations:** return `flags_raised:[{code:'E1', message}]`. E-code routing to roles already drives run visibility (`ESCALATIONS[..].decision_roles`). Agents can never clear flags (K2 kills the run).
- **Kill:** `ctx.kill('K3', reason, evidence)`. **Web search:** only Steps 2,4,5,6,7 (`ctx.webSearchAllowed`).
- **Retries:** transient provider errors and schema-invalid output are retried 2x by the wrapper; business counters (revision, send-back) are separate from technical retries (`attempt` vs `revision`).
- **KB:** add **new versioned files** in `app/kb/` (`KB-COMP-v1.json`, etc., with id/version/custodian/authority/purpose/effective_date/change_note/content). Never edit a released file. Runtime has no KB write path (G5).
- **Rerun/supersede:** insert a new `step_results` attempt/revision and move `step_current`; never delete. Dependency data is in `contracts/registries.mjs` (`RERUN_ON_CHANGE`).

## 5. Your scope (Master Spec 15.1, 16.3, 23)

**Steps 2-5, contiguous block:** Step 2 Market Pay Analyst (OEWS/BLS dataset, occupation + area matching, KB-SYN, job-ad evidence, **C1-C4, E1-E4**, Step-2 correction/SOC override behavior); Step 3 Job Description Writer (locks on title, pay range, skills); Step 4 Bias & Compliance Reviewer (**3<->4 loop, E5/E6**, KB-LANG starter scan, pay-rule source); Step 5 Sourcing Strategist (**C5**, no individual-person channels).
**KB you maintain:** KB-COMP, KB-BLS (+ KB-BLS-v2 manifest), KB-SYN, KB-LANG, KB-SRC, sourcing part of KB-COST, KB-AGT-02..05.
**Tests you own:** T2, T3; G1, G3; pay/OEWS/source/posting/compliance/sourcing guardrails.
Key spec sections: 7, 8.5, 10, 11, 14A.4-14A.6, 15.4.5, 21.4-21.7, 21.10-21.11. The frozen step output keys are in `contracts/registries.mjs` (`STEP_OUTPUT_KEYS`).

**Handoff B gate (T+7):** a working **Steps 1-5** flow: OEWS/pay evidence and C1-C5, 3<->4 compliance revision behavior, sourcing, traceability, and at least one compensation/compliance escalation (E1-E6) demonstrated in the master app; Member 3 cross-reviews and accepts. Hand over with the Section 15.4.7 / 21.15 evidence pack (version, contract sections used, KB/prompt versions, fixture run IDs, expected vs actual JSON, sources/calcs/flags, token/error behavior, limitations, "no frozen interface changed").

## 6. Hard rules (Sections 15.4, 21.12-21.13)

1. Do not rename/remove/retype/reinterpret frozen fields, enums, IDs, calculations, escalation/kill semantics, persistence entities or dependency rules. Contract wins over convenience.
2. Do not modify `app/contracts/**`, frozen columns/triggers in `db/schema.mjs`, state transitions, `KB-REQ-v1`, T1-T5/G1-G5 ids, or Step 1 behavior (except to fix a defect, with a test and a note in your handoff).
3. Orchestrator changes (e.g. `revision` increments for 3<->4, rerun executor) are shared platform code: keep them small, tested, and report them.
4. No secrets in git: `.env`, `*.db`, `*.xlsx`, `*.zip`, logs are ignored. The OEWS xlsx and `app/data/oews.db` stay **local** (run your import utility once per machine).
5. If information is missing or a contract conflict appears, **do not guess**: use the Cross-Member Information Request format (Section 21.13) and continue unaffected work.
6. Mock-mode tests must stay green. Never mark live-provider behavior as verified unless you ran it against a real provider.
7. Branch `m2/steps-2-5`; commit per meaningful accepted change; run `npm test` before every commit.

## 7. Open items that touch you

| # | Item | Needed from you | Affects |
|---|---|---|---|
| 1 | **CC-001**: two different "frozen" envelopes (21.3 vs Appendix B). 21.3 is implemented in `contracts/envelope.mjs` | Team decision; tell Member 1 if you need Appendix B fields (e.g. `flags_cleared_requests`, `usage`) | All steps' agent interface; rerun envelope tests |
| 2 | **CC-002**: `closed` state in 6.1 is not in the enum | None for you; blocks Member 3's human reject | Step 9 |
| 3 | **KB-TEST-v1 is a DRAFT** (fixture values pending team approval) | Approve, or supply final T1-T3 values; **calibrate T2** to ~20% below the real BLS p50 via `KB-TEST-v2` | T2 flow, `kb`/`step1` tests |
| 4 | Defaults chosen by Member 1 to confirm: DEC-02 (start-date flag `START_DATE_SOON`, <28 days; past date invalid), DEC-03, 06, 07, 10, 11 | Confirm or object | Persistence/flags |
| 5 | **D5** demo roles/locations (OPEN); OEWS functionality is not limited to them | Propose 2-3 metros/roles | Fixtures, demo |
| 6 | **D2** provider key ownership/payment (OPEN) | Only if you do live-model validation | Live testing |
| 7 | **O1/O2** approved-domain list and KB-COST constants (CONFIGURABLE) | You own KB-SRC / sourcing costs; use cited, versioned KB files | Source fitness, C5 |

## 8. Known gotchas

- After Step 1 passes the run is `running` with `current_step = 2`; with no handler, `POST /api/runs/:id/next` returns `409 STEP_NOT_IMPLEMENTED` and changes nothing. Registering your Step 2 makes it executable.
- `attempt` increases on every execution; `revision` stays 1 until your 3<->4 loop increments it (the wrapper currently executes revision 1 only).
- Flag IDs are `F1..` per run; the governed id is the flag `code` (`E1`, `K3`, `START_DATE_SOON`).
- Costs: only `mock-1` is priced (zero). Do not add real model prices unless verified against the provider (O4).
- The Mock provider is deterministic; `providers.mock.injectFailure('transport'|'invalid_json'|'no_credit', n)` is for tests only.
- Tests run from `app/`: `npm test`. `todo` lines are blocked/not-applicable tests, **not passes**; when your steps land, convert the relevant ones in `tests/handoff-a.test.mjs` into real tests and state PASS/FAIL/BLOCKED/NOT YET APPLICABLE accurately.

## 9. Contact / escalation

Questions on platform behavior, contract interpretation, or a needed shared-code change: send Member 1 a Cross-Member Information Request
(requesting module, responsible domain, exact field/section needed, why and what is blocked, response format, placeholder allowed?, fits Core Contract v1.1 or needs a change proposal, test to rerun).
