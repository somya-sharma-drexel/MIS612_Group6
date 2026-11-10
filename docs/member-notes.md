# Notes for Member 2 (and later Member 3 / Member 1 final block)

Read [HANDOFF_A.md](../HANDOFF_A.md) first, then [decisions.md](decisions.md) and [contract-change-log.md](contract-change-log.md).

## What you consume (do not redesign)

| Interface | Where | Use |
|---|---|---|
| Frozen contracts | `app/contracts/index.mjs` | IDs, enums, request fields, envelope, numeric/trace, registries (C/E/K), steps, dependency data, transitions |
| Step registration | `orchestrator.registerStep(def)` in `app/server/bootstrap.mjs` | Add your step; do **not** create a parallel execution path |
| Mock responders | `providers.mock.registerResponder(step, fn)` | Deterministic Mock output for your step (no key needed) |
| Accepted upstream output | `ctx.upstream(step)` | Read accepted, persisted outputs - never copy prose |
| Model call | `ctx.callModel({request, inputs, ...})` | Provider-neutral; K4 pre-call guard, usage capture, schema validation of the response envelope |
| Registers | return `sources`, `calculations`, `flags_raised` from `run(ctx)` | The orchestrator validates and writes them atomically (`app/server/registers/index.mjs`) |
| KB | `ctx.kb.get('KB-...')` | Read-only, deep-frozen. Add a **new versioned file** in `app/kb/` for any KB change |
| Kill | `ctx.kill('K3'|..., reason, evidence)` | Stops the run correctly |
| Audit log | automatic per attempt; add detail via `retrieved` / `summary` in your return | Do not write the log yourself |

## Step definition contract

```js
orchestrator.registerStep({
  step: 2, agent: 'Market pay analyst', instructionKb: 'KB-AGT-02-v1', kbRefs: ['KB-COMP-v1', 'KB-SRC-v1', 'KB-BLS-v1'],
  validateOutput(output) { return []; },            // string[] of schema errors; use the frozen Section 21.4 keys
  async run(ctx) {
    const intake = ctx.upstream(1);                  // { status:'passed', validated_request: {...} }
    const resp = await ctx.callModel({ request: intake.validated_request, inputs: {...} });
    return { output: resp.output, sources: [...], calculations: [...], flags_raised: [{ code: 'E1', message }], summary: '...' };
  },
});
```

`run(ctx)` may throw `ctx.kill(...)`. Transient provider errors and schema errors are retried by the orchestrator (2x).
Return `stepStatus` (`passed|revise|sent_back|escalated|...`) when it is not `passed`.

## Things deliberately left for you

- Step 2-5 handlers, prompts (`KB-AGT-02..05`), KB-COMP / KB-SRC / KB-LANG / KB-BLS / KB-SYN / sourcing part of KB-COST.
- The OEWS import utility (`app/tools/`) and dataset (local, gitignored).
- Rerun/invalidation **executor** for Step 3<->4 and Step 9 changes: the dependency matrix is data in `contracts/registries.mjs`
  (`RERUN_ON_CHANGE`); the append-only `step_results` + `step_current` pointer are what you use to supersede old results
  (insert a new attempt/revision and move `step_current`; never delete).
- `E1-E8` raising: raise via `flags_raised` with `code: 'E1'` etc.; routing to roles is already in `ESCALATIONS[..].decision_roles`
  and drives run visibility (`store.canView`).
- Run `revision` increments for the 3<->4 loop (a new `step_results` row with `revision+1`); the wrapper currently executes
  revision 1 - extend `executeStep` minimally and add tests; this is shared platform code, keep changes small and tested.

## Do not modify without a contract-change entry

`app/contracts/**`, `app/server/db/schema.mjs` frozen columns, state transitions, enums, `KB-REQ-v1`, `KB-TEST-v1` fixture ids,
Step 1 output shape, the append-only triggers.
