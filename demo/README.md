# Recording the demo together (shared demo snapshot)

Three people play three personas on **one hiring run**, one after another. Each person works on their own computer with their own
copy of the app. Between turns the run is handed over with a small text file, the **snapshot** (`demo/state/demo-state.json`),
that goes through GitHub. The app's real database is never shared or committed.

## The idea in one minute

1. The first person runs their part, then **exports** the snapshot, commits and pushes it.
2. The next person **pulls**, **imports** the snapshot into their own database, runs their part, exports and pushes.
3. The last person finishes the run. Everyone can import the final file to replay or check the result.

## What is (and is not) in the snapshot

- **In it:** the run's data only: the request, every step result and attempt, the audit log, sources, calculations, flags,
  human decisions and the final package inputs. It is plain readable JSON, so Git shows what changed.
- **Never in it:** passwords, sessions, settings, **API keys** (export refuses to write anything that looks like a key), or user accounts.
  Accounts are created by the app itself; the snapshot only records usernames such as `hiring_manager`.
- **Sealed:** every row has a fingerprint. If someone edits the file by hand, import refuses it.

## Suggested cast and order

| Turn | Who | Persona(s) to sign in as | What they do |
|---|---|---|---|
| 1 | Somya | `hiring_manager` | Create the run (use test case **T2** so there is something to decide), run the steps until it stops at the Human Checkpoint, record the Hiring Manager's approval of **E1**. |
| 2 | Jessica | `compensation_reviewer`, `compliance_reviewer` | Approve **E1** (compensation half) and **E5** (compliance). |
| 3 | Fia | `run_owner` | Final sign-off, then **Assemble final package**, open the package page and the PDF. |

(Any split works. A persona can only decide what the app routes to it.)

## Exact steps for each turn

Run these from the `app/` folder. Passwords: set your own with `HPG_DEMO_PASSWORD` or the first-run screen; they are never shared.

```bash
# 0. once, before you start: a DEDICATED database for the demo (see "Rules" below)
#    PowerShell:  $env:HPG_DATA_DIR = "C:\hpg-demo-data"        bash:  export HPG_DATA_DIR=~/hpg-demo-data

# 1. get the latest snapshot (not needed for turn 1)
git pull
npm run demo:import -- ../demo/state/demo-state.json --dry-run   # optional: shows what would change
npm run demo:import -- ../demo/state/demo-state.json

# 2. run the app and record your part
npm start                       # open http://127.0.0.1:3000, sign in as your persona(s)

# 3. stop the app (Ctrl-C), export, hand over
npm run demo:export             # writes ../demo/state/demo-state.json
git add ../demo/state/demo-state.json
git commit -m "Demo: <your name> part recorded"
git push
```

On success the tool prints each run's status and step, and for finished runs `package verified: yes`.

## Rules (please follow these)

- **Use a dedicated database for the demo** (the `HPG_DATA_DIR` line above) and **never delete another member's run**.
  If your database has other runs from practising, export only the demo run: `npm run demo:export -- --run R-0001`.
- **One person at a time.** Do not work on the same run in parallel. If you do, import is refused with
  `DEMO_STATE_DIVERGED` and nothing is changed. To recover: stop the app, delete your own local data file
  (`<HPG_DATA_DIR>/hpg.db`) and import the latest snapshot of whoever went last.
- A snapshot only **continues** the run you already have if your copy is exactly what that file started from.
  Importing an older file than your copy is refused for the same reason.
- **Keys are never stored.** Each person uses their **own** key on their own computer (`app/.env` or the sign-in screen).
  Do not paste a key into a request: export would refuse the whole run.
- **Mixed providers are fine.** The model used is recorded on every step, so one person can run Steps 1-8 live and the next can assemble
  with another provider (or Mock). Step 10's summary is written by the provider **of whoever assembles**, so that person needs a working
  provider (or switch to `mock` on the sign-in screen).

## REHEARSAL CHECKLIST (do this BEFORE you record)

The live Anthropic/OpenAI adapters are implemented but **not yet verified against the real services**. A rehearsal with your own key
finds problems before the camera is on.

- [ ] Use a **scratch** database so the rehearsal never touches the demo one: `HPG_DATA_DIR=<some other folder>`.
- [ ] Put your own key in `app/.env` (`ANTHROPIC_API_KEY=...`, `HPG_PROVIDER=anthropic`; for OpenAI also `HPG_OPENAI_MODEL=...`) and restart.
- [ ] Check the header says **Provider: anthropic** (or openai). Create a run with test case T2.
- [ ] Watch Steps 1-8: every card should turn green. A red **failure banner** names the step, the error code and the fix.
- [ ] Note the cost (Run log and cost page). Live steps cost real money; use fictional data only.
- [ ] Know the safety nets: **Retry failed step** on the run page, and **Mock** as the fallback (sign out, choose `mock`, sign in, retry).
- [ ] Do the whole hand-over once on scratch data: export, then import into a second empty database and confirm `package verified: yes`.
- [ ] Only then switch to the dedicated demo database and record. If a take fails halfway, retry the step or switch to Mock; do not export until the run is where you want it.

## Troubleshooting

| You see | Meaning | Do |
|---|---|---|
| `DEMO_STATE_DIVERGED` | Your copy and the file have different histories. | See the rules above (fresh database + latest file). |
| `DEMO_STATE_INVALID ... changed after export` | The file was edited or damaged. | Pull the file again; never edit it by hand. |
| `DEMO_STATE_SECRET` | A run contains something that looks like a key. | Remove that run or export other runs with `--run`. Nothing was written. |
| `DEMO_STATE_UNSUPPORTED ... newer version` | The file was made by newer code. | `git pull` the latest code first. |
| `already up to date` | You already have exactly this state. | Nothing to do. |
