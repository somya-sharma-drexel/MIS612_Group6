# Hiring Plan Generator

Advisory, agentic web application that turns one fictional hiring request into one auditable hiring plan.
Authoritative requirements: **Hiring Plan Generator - Master Specification v1.0** with **Core Contract v1.1 (FROZEN)**.
This repository is built sequentially: **Member 1 -> Member 2 -> Member 3 -> Member 1**.

> Boundary: hiring-process planning only. No candidate screening, ranking, contacting or rejecting; no applicant
> data; no job-board, email or ATS actions. Fictional requests only.

## Current state: Final Integration (all three blocks merged, Step 10 added)

| Area | Status |
|---|---|
| Platform (server, SPA UI, persistence, orchestrator, mock provider, auth, logging, registers, KB loader) | Done |
| Core Contract v1.1 as code (`app/contracts/`) | Done |
| Step 1 - Intake (validation, flags, return/correction, K3 scope screen) | Done |
| Steps 2-5 (Member 2), Steps 6-9 (Member 3) | Done, merged (Handoff B and C) |
| Step 10 Package Assembler, Final Package page and PDF, K1/K4 recovery, full T1-T5/G1-G5 regression | Done (see [HANDOFF_FINAL.md](HANDOFF_FINAL.md)); team acceptance and feature freeze pending |

See [HANDOFF_FINAL.md](HANDOFF_FINAL.md) for the Final Integration report, [HANDOFF_A.md](HANDOFF_A.md) for the first handoff, [SETUP.md](SETUP.md) for setup from a fresh clone, and
[docs/member-notes.md](docs/member-notes.md) for how to plug in Steps 2-9.

## Quick start

Requires Node.js 24.x. No `npm install` is needed (zero external packages, no build step).

```bash
cd app
npm test
npm start
```

Open http://127.0.0.1:3000. On first run (no `HPG_DEMO_PASSWORD`), set the shared demo password on the sign-in screen
(only possible from the same machine). Mock mode is the default and needs no AI key. To try a live model with your own key see [SETUP.md](SETUP.md) section 8 (implemented, unverified).

## Layout

```
app/contracts/   FROZEN Core Contract v1.1: ids, enums, request, envelope, numeric/trace, records, registries, transitions
app/server/      http (routes) | auth | config | db (schema, store) | orchestrator | providers | registers | logging | kb | steps/step1
app/kb/          Versioned read-only knowledge-base artifacts (KB-REQ-v1, KB-TEST-v1, KB-AGT-01-v1)
app/public/      Plain HTML/CSS/JS single-page UI (hash routes, no build step)
app/tests/       node:test suite (run from app/: npm test)
app/data/        Runtime data only (hpg.db, later oews.db) - gitignored, never committed
docs/            decisions, contract-change log, member notes, traceability, test matrix
```

## Ground rules for every member

1. Spec v1.0 + Core Contract v1.1 win over convenience. Never rename/retype/reinterpret a frozen field, enum, ID,
   calculation, escalation/kill semantic, persistence entity or dependency rule. If you think one must change, stop and
   open an entry in [docs/contract-change-log.md](docs/contract-change-log.md) (Section 18.1 process).
2. Agents return JSON only. All state is written by the orchestrator (`app/server/orchestrator`). Step modules and
   providers must not import `server/db` (enforced by `tests/architecture.test.mjs`).
3. One shared persistence layer; no private databases or parallel schemas.
4. Secrets stay server-side or memory-only. Never commit keys, passwords, `.env`, `*.db`, logs or generated provider output.
5. Keep `npm test` green before every commit and before every handoff.
