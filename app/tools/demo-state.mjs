// Demo snapshot CLI (see demo/README.md).
//   node tools/demo-state.mjs export [--out <file>] [--run R-0001,R-0002]
//   node tools/demo-state.mjs import <file> [--dry-run]
// Uses the same database as the app (HPG_DATA_DIR / app/data). Default snapshot: <repo>/demo/state/demo-state.json
import fs from 'node:fs';
import path from 'node:path';
import { loadDotEnv, loadConfig, APP_ROOT } from '../server/config/index.mjs';
import { createServices } from '../server/bootstrap.mjs';
import { exportDemoState, importDemoState, serializeSnapshot, summarizeEntry, DemoStateError } from '../server/demo/state.mjs';

const DEFAULT_OUT = path.resolve(APP_ROOT, '..', 'demo', 'state', 'demo-state.json');

function parseArgs(argv) {
  const out = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') out.flags.dryRun = true;
    else if (a === '--out' || a === '--run') out.flags[a.slice(2)] = argv[++i];
    else if (a.startsWith('--')) throw new DemoStateError('DEMO_STATE_USAGE', `Unknown option ${a}.`);
    else out._.push(a);
  }
  return out;
}

const line = (s) => console.log(s);
const countsText = (n) => Object.entries(n).filter(([, v]) => v).map(([k, v]) => `${v} ${k.replaceAll('_', ' ')}`).join(', ') || 'nothing new';

async function main() {
  const { _: [cmd, file], flags } = parseArgs(process.argv.slice(2));
  if (!['export', 'import'].includes(cmd)) throw new DemoStateError('DEMO_STATE_USAGE', 'Usage: node tools/demo-state.mjs export [--out file] [--run R-0001,...]  |  import <file> [--dry-run]');
  loadDotEnv();
  const config = loadConfig();
  const svc = createServices(config);
  try {
    if (cmd === 'export') {
      const runIds = flags.run ? flags.run.split(',').map((s) => s.trim()).filter(Boolean) : null;
      const snapshot = exportDemoState(svc.store, { runIds, appVersion: config.appVersion, secrets: [config.envKeys.anthropic, config.envKeys.openai, ...Object.values(svc.providers.memory.keys)] });
      if (!snapshot.runs.length) throw new DemoStateError('DEMO_STATE_EMPTY', 'This database has no runs to export. Create a run first (or point HPG_DATA_DIR at the database you used).');
      const out = path.resolve(flags.out ?? DEFAULT_OUT);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, serializeSnapshot(snapshot));
      line(`Exported ${snapshot.runs.length} run(s) to ${out}`);
      for (const e of snapshot.runs) { const s = summarizeEntry(e); line(`  ${s.run_id}  ${s.status} (step ${s.current_step})  ${s.steps} step results, ${s.decisions} decisions, ${s.flags} flags, ${s.log_entries} log entries`); }
      line('Next: git add the file, commit and push so the next person can import it. No keys, passwords or sessions were written.');
    } else {
      if (!file) throw new DemoStateError('DEMO_STATE_USAGE', 'Tell me which file to import: node tools/demo-state.mjs import <file>');
      let snapshot;
      try { snapshot = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')); } catch (e) { throw new DemoStateError('DEMO_STATE_INVALID', `Could not read ${file} as a snapshot (${e.code ?? 'not valid JSON'}).`); }
      const result = importDemoState(svc.store, snapshot, { dryRun: !!flags.dryRun });
      line(`${result.dryRun ? 'DRY RUN (nothing changed): would import' : 'Imported'} ${result.runs.length} run(s) from ${path.resolve(file)}`);
      for (const r of result.runs) {
        const verb = { insert: 'new run', continue: 'continues your copy', unchanged: 'already up to date' }[r.action];
        let tail = '';
        if (!result.dryRun && r.status === 'completed') { const v = svc.orchestrator.verifyPackage(r.run_id); tail = v ? `  package verified: ${v.verified ? 'yes' : `NO (${v.errors[0]})`}` : ''; }
        line(`  ${r.run_id}  ${verb}  ${r.status} (step ${r.current_step})${r.action === 'unchanged' ? '' : `  [${countsText(r.new_rows)}]`}${tail}`);
      }
      if (!result.dryRun) line('Next: start the app (npm start), sign in as your persona and open the run.');
    }
  } finally { svc.store.close(); }
}

main().catch((e) => {
  if (e instanceof DemoStateError) { console.error(`\n${e.message}\n(code: ${e.code})`); process.exit(1); }
  console.error(e); process.exit(2);
});
