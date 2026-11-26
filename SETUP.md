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
| `HPG_PROVIDER` | mock | `mock` (default, no key) / `anthropic` / `openai`. The live adapters are implemented but **unverified** (see section 8). The provider can also be switched on the sign-in screen (memory only, resets on restart). |
| `HPG_TOKEN_CAP` | 500000 | Per-run K4 cap (Decision O3). |
| `HPG_TOKEN_CAP_MAX` | 750000 | Highest per-run cap a Run Owner may set when continuing a K4-stopped run. |
| `HPG_DATA_DIR` | `app/data` | Runtime databases live here. |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | unset | **Your own key.** Server-side only; never logged or returned. UI-entered keys are memory-only. |
| `HPG_ANTHROPIC_MODEL` | claude-opus-5-5 | Model id (configuration, Decision O4). |
| `HPG_OPENAI_MODEL` | unset | No default: set a model id your OpenAI account can use, or OpenAI runs fail with `NO_MODEL_CONFIGURED`. |
| `HPG_ANTHROPIC_BASE_URL` / `HPG_OPENAI_BASE_URL` | vendor URLs | Only for proxies or tests. |
| `HPG_PROVIDER_TIMEOUT_MS` | 240000 | Per vendor call. |
| `HPG_WEB_SEARCH_MAX_USES` | 5 | Max web searches per research step (Anthropic). |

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

## 8. Using a live AI provider (optional, your own key)

Mock mode is the default and is what every automated test uses. To try a real model on your own machine:

1. Get your own API key from Anthropic or OpenAI. **Each person uses their own key locally; do not share a key, paste it into chat, or commit it.**
2. Put it in `app/.env` (gitignored), for example `ANTHROPIC_API_KEY=...` and `HPG_PROVIDER=anthropic`, then restart `npm start`.
   Or leave `.env` alone, open the sign-in screen, choose the provider, paste the key and press **Save key (memory only)**; it disappears when the server restarts.
3. For OpenAI also set `HPG_OPENAI_MODEL` to a model id your account can use (there is deliberately no default). The Anthropic model defaults to `claude-opus-5-5` and can be changed with `HPG_ANTHROPIC_MODEL`.
4. The header shows **Provider: ...**. Create a run as usual. If a step fails, the run page now says why (missing key, rejected key, no credit, no model configured) and what to do; fix it and press **Retry failed step**.

Things to know:
- **Real cost.** Every step is a paid call: a full run is roughly a dozen calls, plus web searches on Steps 2, 4, 5, 6 and 7. The per-run token cap (default 500,000; the Run Owner can raise it to 750,000) still applies. Cost shown in the app is an **estimate** from price rows marked unverified; OpenAI has no price row, so its cost shows as 0.
- **Fictional data only.** The request details are sent to the vendor you choose.
- **Unverified.** The adapters are tested only against local fake servers, so request shapes, web-search behaviour, citation quality and real costs are **not verified against the live services**. Treat the first live runs as a trial and report problems.
- Web search is used only on Steps 2, 4, 5, 6 and 7, and every web source still passes the application's own source-fitness checks.

## 9. Recording the demo together (shared snapshot)

To hand one run from person to person through GitHub (export, push, pull, import) read **[demo/README.md](demo/README.md)**:
`npm run demo:export` / `npm run demo:import -- <file>` from `app/`. It covers the sequence, the rules (dedicated database, one person at a time),
what is and is not in the file (no keys, passwords or sessions) and the rehearsal checklist to run with your own key before you record.

## 10. Watching what the app does (plain-language event log)

The app narrates what happens, one short sentence per event ("Signed in: viewer (viewer).", "API key for anthropic saved successfully (memory only; it is never shown or stored).", "Step 2 Market pay analyst model call succeeded (...): 357 tokens in, 345 out, 2 ms.", "Run R-0001 is complete."). Each line is printed in the terminal **and** appended to a file:

- default file: `app/data/events.log` (the data folder is gitignored; `*.log` is ignored too, so it is never committed). Override with `HPG_EVENT_LOG`.
- follow it live in PowerShell: `Get-Content app/data/events.log -Wait -Tail 20`.

The log holds only names of people and roles, run ids, step numbers, status words, error **codes**, counts, token numbers, model ids and provider names. It never contains passwords, session tokens, provider keys (whole or partial), anything typed into a request, model output, or raw vendor error text. A sign-in with an unknown user name is logged as "an unknown user name", so a password typed into the wrong box is not written down. If the file cannot be written the app keeps running and the terminal still shows the events.
