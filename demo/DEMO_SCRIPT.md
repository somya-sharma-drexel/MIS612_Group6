# Demo script: "One hire, three desks"

A role-play of one real hiring request moving through three people. Each person signs in as their own persona, does only what that
persona is allowed to do, and hands the run on. Mechanics (export/import/rules) are in [README.md](README.md); this file is the
story and the run of show.

## Cast

| Scene | Person | Plays | Business role in the story | App persona (username) |
|---|---|---|---|---|
| 1 | Somya | **Hiring Manager** | Has an open marketing role and a budget. Submits the requisition. | `hiring_manager` |
| 2 | Jessica | **Talent team** | Reviews the AI-built plan: pay is checked against the market, compliance is checked. | `compensation_reviewer`, then `compliance_reviewer` |
| 3 | Fia | **Admin / Run Owner** | Accountable approver. Signs off, assembles the final package, hands it to the business. | `run_owner` |

(Optional fourth cameo, anyone: `viewer`, to show a read-only user who cannot act.)

## The story (say this at the start, 20 seconds)

"A hiring manager wants to open a role but does not know if the budget is realistic. Our system turns the request into a full hiring
plan: market pay, a posting, an interview plan, a bias check. It never decides alone. Anything risky stops and goes to the right
human, and the last word belongs to the accountable owner."

Use fixture **T2 - Below market**. The budget is about 20% under the market median, so the system *must* stop and ask humans
(escalation **E1**, pay vs market), and the posting is held for compliance review (**E5**). That gives each of the three people a
real decision to make. T1 would sail through with nothing to hand over.

## Run of show

### Scene 1: Hiring Manager submits (Somya, about 4 min)

1. Sign in as `hiring_manager`. Point at the header: **Provider: anthropic** (live) so the audience knows it is real.
2. **New request.** Optional wow moment first: paste a sentence into *Describe the role in plain English* and click prefill
   (for example: "We want to hire a Mid level Marketing Manager in Charlotte NC. Salary range: 75k to 100k. Hybrid 3 days in office.
   Start Date: February 1 2027. Skills - Adobe, AEM, MS Office"). Say: "It only fills the form; it never submits and never guesses."
3. For the actual demo run, choose fixture **T2 - Below market** from the dropdown so the numbers are the agreed ones. Submit.
4. Start the run. Narrate the steps as the cards turn green: 1 intake check, 2 market data (web search, sources listed),
   3 posting, 4 cost, 5 comparison, 6 interview plan, 7 critic review, 8 gates. Do not wait in silence: the Run log page shows each
   model call, tokens and cost.
5. The run **stops at the Human Checkpoint** with escalations. Say: "The system just refused to go on alone."
6. Open the escalation list. E1 is routed to *you and the compensation reviewer*. Record your half (Hiring Manager) of E1:
   choose "adjust budget" or "accept risk" with a one-line reason.
7. Stop the app. Export and push:

```powershell
npm run demo:export
git add ../demo/state/demo-state.json
git commit -m "Demo: Somya (hiring manager) part recorded"
git push
```

Hand-off line: "Over to the talent team."

### Scene 2: Talent team reviews (Jessica, about 4 min)

1. `git pull`, then `npm run demo:import -- ../demo/state/demo-state.json`, then `npm start`.
2. Sign in as `compensation_reviewer`. Open the run (it appears because it is routed to this persona). Show the **market evidence**
   and the **budget gap** (about 20% below median, sources cited). Decide the **E1** compensation half with a reason.
3. Sign out, sign in as `compliance_reviewer`. Open the **posting** and the flags. Say: "A different person with a different
   responsibility checks wording and fairness." Decide **E5**.
4. Show the contrast: while signed in as `compliance_reviewer`, the E1 buttons are not available. Say: "A persona can only
   decide what the app routes to it."
5. Export, commit, push (message: "Demo: Jessica (talent team) part recorded").

Hand-off line: "Over to the admin for final approval."

### Scene 3: Admin signs off (Fia, about 4 min)

1. Pull, import, start the app. Sign in as `run_owner`.
2. Open the run. Show the **audit trail** of who decided what and when (Hiring Manager, Compensation, Compliance).
3. Give the **final sign-off**.
4. Click **Assemble final package**. Show the package page: every number is traced to a source or calculation, and the page says
   the package was re-verified. Open the **PDF** (one-page summary).
5. Closing line: "From request to approved package, three people, every decision recorded, nothing decided by the AI alone."
6. Export the final snapshot (message: "Demo: final package assembled"), push. Everyone can import it to replay the result.

## Optional extra scenes (only if time allows)

- **Guardrail (G4):** in Scene 1, instead of T2, pick the guardrail fixture about a named candidate. The run is refused up front:
  "This tool plans roles, never judges people."
- **Return to requester (T5 incomplete):** the Run Owner sends the run back; the Hiring Manager fixes it and resubmits.
- **Limits (K4):** the Run Owner raises the token cap and continues. Mention only; do not do live.

## What to rehearse (see the full checklist in README.md)

- [ ] Each person tests on a **scratch database** with their own key, T2 end to end, before the take.
- [ ] Fix the **order and the wording** of your reasons in advance; the audience reads them on screen.
- [ ] Keep Mock as a fallback: if a live step fails, use *Retry failed step*; if it keeps failing, sign out, switch provider to
      `mock`, retry. The recording still shows the real workflow.
- [ ] Do the hand-off once for real between the three laptops: export, push, pull, import, `package verified: yes`.
- [ ] One person at a time, dedicated demo database (`HPG_DATA_DIR`), never delete someone else's run.

## Timing

About 12-14 minutes of screen time (4 + 4 + 4, plus intro and close). Cut the optional scenes first.
