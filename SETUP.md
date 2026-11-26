# Setup from a fresh clone

## 1. Prerequisites (Master Specification, Prerequisites A-E)

- **Node.js 24.x** (built-in `node:sqlite`, `node:http`, `node:test`). Check: `node --version`.
  On Windows, open a fresh PowerShell after installing so PATH refreshes.
- A modern browser. Git.
- Keep the clone path short on Windows (260-character limit). OneDrive-synced folders can lock SQLite files; prefer a local
  path such as `C:\src\hpg`.
- No AI API key is needed. **Mock mode is the default** and every member can run all deterministic tests with it.

## 2. Clone and verify

```bash
git clone <repo-url> hpg
cd hpg/app
npm test
```

Expected: `fail 0`. Some tests appear as `todo` - those are declared **BLOCKED BY LATER BLOCK** or **NOT YET APPLICABLE**
(see [docs/test-matrix.md](docs/test-matrix.md)); they are not passes.

## 3. Run

```bash
npm start
```

Open http://127.0.0.1:3000. Personas (usernames): `hiring_manager`, `run_owner`, `compensation_reviewer`,
`compliance_reviewer`, `viewer`. They share one demo password.

Set the password **either**:
- environment: `HPG_DEMO_PASSWORD` (set before first start), **or**
- first-run screen on the sign-in page (works only from the local machine, only while no password exists).

## 4. Configuration (environment or `app/.env`, never committed)

See [.env.example](.env.example). `app/.env` is read at startup if present and does not override real environment variables.

| Variable | Default | Notes |
|---|---|---|
| `HPG_PORT` / `HPG_HOST` | 3000 / 127.0.0.1 | Binding beyond loopback is a classroom/local-demo risk: provider settings then require a signed-in run owner. |
| `HPG_DEMO_PASSWORD` | unset | Seeds hashed passwords on first start only. |
| `HPG_PROVIDER` | mock | `anthropic`/`openai` adapters are **not implemented / unverified** in Handoff A. |
| `HPG_TOKEN_CAP` | 500000 | Per-run K4 cap (Decision O3). |
| `HPG_TOKEN_CAP_MAX` | 750000 | Highest per-run cap a Run Owner may set when continuing a K4-stopped run. |
| `HPG_DATA_DIR` | `app/data` | Runtime databases live here. |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | unset | Server-side only; never logged or returned. UI-entered keys are memory-only. |

Reset local state by stopping the server and deleting `app/data/hpg.db*`.

## 5. BLS OEWS dataset (Member 2)

The app works out of the box: `app/kb/KB-BLS-v1.json` is a committed snapshot of the real BLS OEWS May 2025 figures for the
KB-SYN occupations in every area. For every occupation, install the full dataset (optional, local only):

1. Download bls.gov/oes/tables.htm -> **May 2025 -> All data (XLSX)** (`oesm25all.zip`, about 80 MB).
2. `cd app && node tools/import-oews.mjs path/to/oesm25all.zip` (the unzipped `all_data_M_2025.xlsx` also works).
3. Check the printed SHA-256 equals `source_sha256` in `kb/KB-BLS-v2.json`. The app then reads `app/data/oews.db` automatically.

The `.xlsx`, `.zip` and `oews.db` are gitignored. Never commit them.

## 6. Git workflow for the sequential M1 -> M2 -> M3 -> M1 build

- `main` always holds the last **accepted** handoff. Tags mark gates: `contract-v1.1`, `handoff-a`, later `handoff-b`, `handoff-c`.
- Each member works on one branch: `m2/steps-2-5`, `m3/steps-6-9`, `m1/step-10-final`. Because work is sequential there are no
  parallel merges; merge to `main` only when the handoff gate passes and the next member has accepted.
- Do **not** modify the active build before your formal handoff. Waiting members may prepare prompts, KB artifacts and tests
  in a separate branch/folder.
- Commit checkpoints: one commit per meaningful accepted change, message = what changed + tests run + result.
- Before every handoff: `cd app && npm test` is green, `git status` is clean, no secrets/data tracked
  (`tests/architecture.test.mjs` verifies this), HANDOFF report updated.
- Knowledge-base artifacts are versioned **by file name**: never edit a released `KB-X-vN.json`; add `KB-X-v(N+1).json` with a
  change note and record which tests were rerun.

## 7. Final package and PDF

After the Run Owner signs off at the Human Checkpoint, the run waits at Step 10. The submitter or the Run Owner presses **Assemble final package**; the run becomes `completed`. Open it from the run page (**Open final package**): the page can be printed, the posting copied, and a **Download PDF** link produces a text-only PDF built by the server from the same stored data (no external packages). The PDF is refused if the stored data changed after assembly. Rendering in a PDF viewer and printing from a browser have not been verified on every platform.

### Demo / fallback runs

For the demo machine (Section 16.7), build three completed fictional runs (clean T1, below-market T2, caught-bias T3) through the real orchestrator:

```bash
cd app
node tools/seed-demo-runs.mjs
```
The runs are stored in `app/data/hpg.db` (gitignored, local only); each package is integrity-verified when created.
