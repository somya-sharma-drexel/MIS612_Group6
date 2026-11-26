// Architecture guardrails: zero packages, only the orchestration layer writes state, agents never touch persistence,
// repository hygiene (no secrets / runtime data tracked).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { APP_ROOT } from '../server/config/index.mjs';

const REPO_ROOT = path.resolve(APP_ROOT, '..');
const walk = (dir, out = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!['node_modules', 'data'].includes(e.name)) walk(p, out); } else if (/\.(mjs|js)$/.test(e.name)) out.push(p);
  }
  return out;
};
// Real import statements only: static imports and re-exports with a from-clause, side-effect imports, and dynamic import calls.
// (A bare word "import" inside a string, e.g. a CLI argument list, is not an import.)
const importsOf = (file) => [...fs.readFileSync(file, 'utf8').matchAll(/(?:^|\n)[ \t]*(?:import|export)\s[^;'"]*?\sfrom\s*['"]([^'"]+)['"]|(?:^|\n)[ \t]*import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
const rel = (f) => path.relative(APP_ROOT, f).replaceAll('\\', '/');

test('zero external npm packages (no dependencies; only node: builtins and relative imports)', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8'));
  assert.ok(!pkg.dependencies && !pkg.devDependencies && !pkg.optionalDependencies);
  assert.ok(!fs.existsSync(path.join(APP_ROOT, 'node_modules')));
  for (const f of [...walk(path.join(APP_ROOT, 'server')), ...walk(path.join(APP_ROOT, 'contracts')), ...walk(path.join(APP_ROOT, 'tests'))]) {
    for (const spec of importsOf(f)) assert.ok(spec.startsWith('node:') || spec.startsWith('.'), `${rel(f)} imports "${spec}"`);
  }
});

test('step modules and providers never import persistence (agents return JSON; orchestrator writes)', () => {
  for (const dir of ['server/steps', 'server/providers']) {
    for (const f of walk(path.join(APP_ROOT, dir))) {
      for (const spec of importsOf(f)) assert.ok(!/db\/|store/.test(spec), `${rel(f)} imports ${spec}`);
    }
  }
});

test('only the composition root constructs the store; registers/orchestrator/auth receive it by injection', () => {
  const importers = walk(path.join(APP_ROOT, 'server')).filter((f) => importsOf(f).some((s) => /db\/store\.mjs$/.test(s))).map(rel);
  assert.deepEqual(importers, ['server/bootstrap.mjs']);
});

test('browser code contains no secrets, no inline script, and never references provider key values', () => {
  for (const f of fs.readdirSync(path.join(APP_ROOT, 'public'))) {
    const src = fs.readFileSync(path.join(APP_ROOT, 'public', f), 'utf8');
    assert.ok(!/sk-[A-Za-z0-9_-]{16,}/.test(src), `${f} contains key-shaped string`);
    if (f.endsWith('.html')) assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(src), 'inline <script> would violate CSP');
  }
});

test('UI never offers resume/applicant upload, publishing, email or ATS actions (advisory boundary)', () => {
  const src = fs.readdirSync(path.join(APP_ROOT, 'public')).map((f) => fs.readFileSync(path.join(APP_ROOT, 'public', f), 'utf8')).join('\n');
  assert.ok(!/type\s*=\s*["']file["']/i.test(src), 'no file inputs');
  assert.ok(!/(upload|publish to|post to job|send email|apply now)/i.test(src.replace(/does not (?:publish|upload)[^.]*/gi, '')), 'no publishing/contact controls');
  assert.match(src, /does not publish|not publish/i, 'advisory banner present');
});

test('.gitignore excludes runtime data, databases, env files, logs and labor data', () => {
  const gi = fs.readFileSync(path.join(REPO_ROOT, '.gitignore'), 'utf8').split(/\r?\n/);
  for (const p of ['app/data/*', '*.db', '*.db-wal', '*.db-shm', '.env', '*.log', '*.xlsx', '*.zip']) assert.ok(gi.includes(p), `.gitignore lacks ${p}`);
  assert.ok(gi.includes('!.env.example') && gi.includes('!app/data/.gitkeep'));
});

test('no tracked file is a database, env file, key, log, or contains key-shaped secrets', (t) => {
  let files;
  try { files = execFileSync('git', ['ls-files'], { cwd: REPO_ROOT, encoding: 'utf8' }).split(/\r?\n/).filter(Boolean); }
  catch { t.skip('git not available on PATH'); return; }
  for (const f of files) {
    assert.ok(!/\.(db|db-wal|db-shm|sqlite|log|pem|key|xlsx|zip)$/i.test(f), `tracked runtime/secret file: ${f}`);
    assert.ok(!/(^|\/)\.env(\.|$)/.test(f) || f.endsWith('.env.example'), `tracked env file: ${f}`);
    if (/\.(mjs|js|json|md|html|css|example)$/i.test(f) && !f.startsWith('app/tests/')) {
      const text = fs.readFileSync(path.join(REPO_ROOT, f), 'utf8');
      assert.ok(!/sk-(ant-)?[A-Za-z0-9_-]{20,}/.test(text), `key-shaped string in ${f}`);
    }
  }
});

test('Step scope: Member 1 (step1), Member 2 (steps 2-5), and Member 3 (steps 6-9 + m3common) and Member 1 final block (step10) exist', () => {
  // Updated by Member 2 at Handoff B. Steps 6-9 belong to Member 3, Step 10 to Member 1's final block.
  assert.deepEqual(fs.readdirSync(path.join(APP_ROOT, 'server/steps')).sort(), ['m2common', 'm3common', 'step1', 'step10', 'step2', 'step3', 'step4', 'step5', 'step6', 'step7', 'step8', 'step9']);
});
