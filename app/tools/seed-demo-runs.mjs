// Demo / fallback runs (Section 16.7: "store fallback demo runs"). Builds completed runs through the REAL orchestrator, exactly
// as the application does: request -> Steps 1-8 -> authorized human decisions -> Run Owner sign-off -> Step 10 package.
// Fictional fixtures only, Mock provider. Runtime data lives in app/data (gitignored); run this once on the demo machine:
//     node tools/seed-demo-runs.mjs            (from app/)
import { pathToFileURL } from 'node:url';
import { ESCALATIONS } from '../contracts/index.mjs';
import { listFixtures } from '../server/kb/fixtures.mjs';

const actor = (role) => ({ username: role, role });

/** @returns {Promise<{test_case:string, run_id:string, status:string, package_verified:boolean}[]>} */
export async function seedDemoRuns(svc, fixtures = ['T1', 'T2', 'T3']) {
  const { orchestrator: o, store, kb } = svc;
  const results = [];
  for (const id of fixtures) {
    const fx = listFixtures(kb).find((f) => f.id === id);
    if (!fx?.request) throw new Error(`Unknown fixture ${id}`);
    const { run } = o.createRun({ actor: actor('hiring_manager'), request: fx.request, test_case_id: id });
    for (let i = 0; i < 24; i++) { const r = await o.advance(run.run_id, actor('hiring_manager')); if (r.run.status !== 'running') break; }
    for (let guard = 0; guard < 8; guard++) {
      const open = store.listFlags(run.run_id).filter((f) => f.status === 'open' && ESCALATIONS[f.code]);
      if (!open.length) break;
      for (const flag of open) {
        for (const role of ESCALATIONS[flag.code].decision_roles) {
          try { o.decideHuman(run.run_id, actor(role), { escalation_id: flag.flag_id, decision: 'approve', reason: 'Demo run: reviewed and accepted by the assigned role.' }); }
          catch (e) { if (e.code !== 'DECISION_ALREADY_RECORDED') throw e; }
        }
      }
    }
    o.signOffHuman(run.run_id, actor('run_owner'), 'Demo run: all decisions recorded; approved for assembly.');
    const done = await o.advance(run.run_id, actor('run_owner'));
    results.push({ test_case: id, run_id: run.run_id, status: done.run.status, package_verified: o.verifyPackage(run.run_id)?.verified === true });
  }
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { loadDotEnv, loadConfig } = await import('../server/config/index.mjs');
  const { createServices } = await import('../server/bootstrap.mjs');
  loadDotEnv();
  const config = loadConfig();
  const svc = createServices(config);
  const results = await seedDemoRuns(svc);
  for (const r of results) console.log(`${r.run_id}  ${r.test_case}  ${r.status}  package verified: ${r.package_verified}`);
  console.log('Sign in as any persona and open Past Runs. Set a demo password first (HPG_DEMO_PASSWORD or the first-run screen).');
  svc.store.close();
}
