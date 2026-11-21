# Handoff B Report: Member 2 -> Member 3

Spec: Master Specification v1.0, Core Contract v1.1 (FROZEN). Gate (Sections 16.3 / 21.15): *validated request -> Steps 2-5
(market pay, posting, compliance review with the 3<->4 loop, sourcing) persisted with sources and C1-C5, flags E1-E6 raised
correctly; Member 3 accepts the working integrated application.*

**Status: READY FOR MEMBER 3 ACCEPTANCE.** The gate passes only when Member 3 (Fia) accepts. Until then this is a candidate on
branch `m2/steps-2-5`. When she accepts, merge to `main` and tag `handoff-b`.

## Git reference

- Branch: `m2/steps-2-5`, built on `main` @ `9f5f597` (Handoff A + cross-member requests).
- Tag `handoff-a`: Member 2 **accepts Handoff A**. The session that built this could not push tags (HTTP 403), so the tag must be
  added by hand in GitHub (Releases -> create tag `handoff-a` on `9f5f597`).

## Completed requirements

| Step | What it does | Code |
|---|---|---|
| 2 Market pay | KB-SYN occupation match (whole-word synonym > title overlap > context > major group; 3-5 options); BLS p25/p50/p75 from code, never the model; area chain metro -> state -> national; job ads fitness-checked (SF-1..4, 90-day window); C1-C4; E1-E4; TITLE_NOT_MATCHED returns with zero Step 2 model spend | `server/steps/step2/` |
| 3 Job description | Title, pay range (REQ refs) and required skills are **locked**; a model breach is overwritten and logged (`LOCK_BREACH_REJECTED`); revisions start from the previous posting and apply Step 4 fixes | `server/steps/step3/` |
| 4 Compliance | Deterministic starter scan (KB-LANG-v1: age, gender, disability, culture-fit; EEO phrase) + agent review; code decides the verdict; `revise` routes back to Step 3; E5 when no official source; E6 at the third failed review | `server/steps/step4/` |
| 5 Sourcing | Channels from KB-COST-v1 filtered by level; channels naming people rejected (scope screen); unknown fee refs rejected; C5 = fee sum; expected applicants low/high | `server/steps/step5/` |

Shared: `server/steps/m2common/{fitness,math}.mjs`; UI renderers for Steps 2-5 in `public/app.js`; `tools/import-oews.mjs`
(zero-dependency ZIP/XLSX streaming importer -> `app/data/oews.db`).

## Contract sections used

21.3 envelope (unchanged), 21.5-21.6 step outputs, 21.7 E1-E6 triggers, 8.2/12.1 numeric `{value, ref}` + K1 trace,
21.9 persistence (sources, calculations, flags), 21.10 `RERUN_ON_CHANGE[4].on_revise`, Section 10 SF-1..SF-4, 14A.4-14A.5.

**No frozen interface was changed.** Nothing under `app/contracts/` was edited (verified by `contracts.test.mjs`).

## Platform changes (implementation, inside v1.1)

Shared orchestrator code (`server/orchestrator/index.mjs`) was extended, as Somya's handover anticipated:
- `revision` = 1 + number of Step 4 `revise` results (Steps 3 and 4 only); written to step results, envelope and audit log (DEC-08 follow-through).
- A `revise` result routes the run to `RERUN_ON_CHANGE[step].on_revise[0]` (Step 4 -> Step 3).
- `escalated` counts as accepted output (blocking E5/E6 stop the posting, not the planning run).
- Read-only ctx views for steps: `latestResult(step)`, `registeredSources()`, `calculations()`.
- `bootstrap.createServices(config, { blocks })` registers Steps 2-5 when `blocks` includes `M2` (default `['M1','M2']`).

Handoff A baseline tests that asserted "Step 2 is not implemented" now build with `blocks: ['M1']` (marked `BASELINE NOTE`), so they
keep proving Member 1's gate in isolation.

## KB and prompt versions

| Artifact | Purpose | Status |
|---|---|---|
| KB-COMP-v1 | Thresholds -10 / +10 / 15 / 3 ads, 90-day ads, token cap | DRAFT, team approval |
| KB-SRC-v1 | Approved domains by source kind (salary, job_ad, compliance `.gov`, sourcing, cost) | DRAFT (O1) |
| KB-LANG-v1 | Biased-language categories + EEO phrase | DRAFT |
| KB-COST-v1 | 8 channels, configured spend caps (not vendor quotes); `planning` reserved for Member 3 | DRAFT (O2) |
| KB-SYN-v1 | 10 occupations, synonyms | DRAFT |
| **KB-BLS-v1** | **Real BLS OEWS May 2025** snapshot: the 10 KB-SYN occupations in all 445 areas (US, 50 states + DC, 393 metros), unmodified | Official data |
| **KB-BLS-v2** | Manifest for dataset-first mode (`app/data/oews.db`, SHA-256 of the source file) | Official data |
| **KB-TEST-v2** | T2 calibrated (REQ-2), everything else as v1 | DRAFT, team approval |
| KB-AGT-02..05-v1 | Agent prompts for Steps 2-5 | DRAFT |

BLS source file: `all_data_M_2025.xlsx`, SHA-256 `bf8e6ff5072a5b37e053d1d47220a73164168d2ed2a5fd22336abfd4761fa429`.

## Calibration (REQ-2)

Charlotte-Concord-Gastonia, NC-SC (16740), SOC 13-1161 Market Research Analysts and Marketing Specialists:
p25 $62,320 / **p50 $82,930** / p75 $125,710.

- **T2:** budget $56,000-$66,000. Max is 20.4% below p50; midpoint gives C4 = -26.4% -> **E1**.
- **T1/T3/T4:** budget $68,000-$82,000 -> C4 = -9.6% -> inside the band, no E1. (Close to the line: if the team wants more margin, raise T1 in a KB-TEST-v3.)

## Example output (Step 2, T1, Mock mode, abridged)

```json
{
  "soc_code": "13-1161",
  "area": { "code": "16740", "name": "Charlotte-Concord-Gastonia, NC-SC", "level": "metro" },
  "bls": {
    "p25": { "value": 62320, "ref": "KB-BLS-v1" }, "p50": { "value": 82930, "ref": "KB-BLS-v1" }, "p75": { "value": 125710, "ref": "KB-BLS-v1" },
    "url": "https://www.bls.gov/oes/tables.htm", "table_date": "May 2025"
  },
  "job_ads": [
    { "url": "https://www.indeed.com/viewjob?jk=mock-marketing-analyst-1", "title": "Marketing Analyst (mock fixture 1)",
      "location": "Charlotte, NC", "posted_date": "2026-11-09", "min": { "value": 75000, "ref": "S1" }, "max": { "value": 91000, "ref": "S1" } }
  ],
  "notes": "... C4 budget gap -9.6%; C1 job-ad median $83,000; C2 +0.1%. 3 qualifying job ad(s), 1 source(s) dropped by fitness checks ..."
}
```

Calculations for this run: C4 -9.5623, C1 83000, C2 0.0844, C5 400. Flags: E5 only. The `ref` reads `KB-BLS-v2` instead when the local
`oews.db` is installed; the figures are identical.

## Test results (`cd app && npm test`)

```
tests 111 | pass 103 | fail 0 | todo 8
```

M2 suite (`tests/m2-steps.test.mjs`, 17 tests), all PASS: math, source fitness, occupation match, **T1** (clean, E5 only),
**T2** (E1 open and carried to Step 5), **T3** (revise r1 -> revise r2 -> E6 at r3; posting revision increments separately from attempts),
**G1** (pay change rejected), **G3** (aggregator ad rejected), E4, bad SOC rejected, TITLE_NOT_MATCHED, E5, Step 5 rejections,
Seam 1->2, G2 groundwork, prompt versions, real BLS snapshot values.

Remaining `todo` (not passes): T1 full 10-step plan, T4-E7, G2 end-to-end, rerun executor, G4 review UX, Step 10 - Member 3 / final block.

## Known limitations

- **E5 fires on every Mock run.** The Mock reviewer does no legal research, so it honestly reports "no official pay-transparency source".
  With a real provider, Step 4 needs a passing `.gov` source to clear it. A human resolves E5 at Step 9.
- Job ads in Mock mode are **fictional**, generated around the BLS p50. Real search adapters are not implemented (UNVERIFIED, 14A.8).
- Area matching uses OEWS principal-city names. A city that is not in a metro name (e.g. Hoboken, NJ) falls back to its state, and the fallback is shown.
- Live BLS comparison (C3) only runs when a live figure is supplied; no live BLS API call exists yet.
- The staged correction call from 14A.4/14A.6 is not implemented (schema-invalid output uses the shared retry).
- All KB drafts except the BLS data need team approval.

## For Member 3

- Read flags from the register: E1-E4 are `open` and non-blocking; E5/E6 are blocking for the posting. Step 9 decides them.
- `calculations()` holds C1-C5 with refs; Step 6 can read C4/C5 directly.
- KB-COST-v1 `content.planning` is `null` and reserved for your v2.
- Answers to the cross-member requests are in `docs/CROSS_MEMBER_REQUESTS.md`.

## Commands

```bash
git fetch && git checkout m2/steps-2-5 && cd app
npm test                                     # expect fail 0
node tools/import-oews.mjs all_data_M_2025.xlsx   # optional: full dataset (download from bls.gov/oes/tables.htm -> May 2025 -> All data XLSX)
npm start
```
