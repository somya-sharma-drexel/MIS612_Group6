// Configuration and secrets (Section 24.6). Secrets come from environment variables or memory-only UI settings.
// They are never written to the database, logs, KB files or browser-facing responses.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const APP_ROOT = path.resolve(here, '..', '..');

/** Minimal .env reader (zero packages). Does not override real environment variables. */
export function loadDotEnv(file = path.join(APP_ROOT, '.env'), env = process.env) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return; }
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    if (env[m[1]] === undefined || env[m[1]] === '') env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

export function readAppVersion() {
  return JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8')).version;
}

export function loadConfig(env = process.env, overrides = {}) {
  const int = (v, d) => (Number.isFinite(Number(v)) && v !== undefined && v !== '' ? Number(v) : d);
  const cfg = {
    port: int(env.HPG_PORT, 3000),
    host: env.HPG_HOST || '127.0.0.1',
    dataDir: env.HPG_DATA_DIR || path.join(APP_ROOT, 'data'),
    kbDir: path.join(APP_ROOT, 'kb'),
    publicDir: path.join(APP_ROOT, 'public'),
    demoPassword: env.HPG_DEMO_PASSWORD || '',
    provider: env.HPG_PROVIDER || 'mock',
    // Spec O3 (RESOLVED): 500,000 total tokens for new runs under the current KB-COMP policy. KB-COMP (Member 2)
    // supersedes this default when it exists.
    tokenCap: int(env.HPG_TOKEN_CAP, 500000),
    // Ceiling for a Run Owner's per-run K4 continuation (Section 14A.6 "configured maximum"; team decision: 750,000).
    tokenCapMax: int(env.HPG_TOKEN_CAP_MAX, 750000),
    appVersion: readAppVersion(),
    envKeys: { anthropic: env.ANTHROPIC_API_KEY || '', openai: env.OPENAI_API_KEY || '' },
    // Real-provider configuration (Decision O4: model ids and prices are configuration, never hard contract values).
    anthropicModel: env.HPG_ANTHROPIC_MODEL || 'claude-opus-5-5',
    openaiModel: env.HPG_OPENAI_MODEL || '',
    anthropicBaseUrl: env.HPG_ANTHROPIC_BASE_URL || 'https://api.anthropic.com',
    openaiBaseUrl: env.HPG_OPENAI_BASE_URL || 'https://api.openai.com',
    providerTimeoutMs: int(env.HPG_PROVIDER_TIMEOUT_MS, 240000),
    webSearchMaxUses: int(env.HPG_WEB_SEARCH_MAX_USES, 5),
    // Automatic run (the real server turns it on in server/index.mjs unless HPG_AUTO_RUN=0; library/test use stays manual).
    autoRun: false,
    sessionTtlMs: 8 * 60 * 60 * 1000,
    ...overrides,
  };
  cfg.dbFile = overrides.dbFile ?? path.join(cfg.dataDir, 'hpg.db');
  // Plain-language event log (one sentence per event). Default: <data folder>/events.log (gitignored); override with HPG_EVENT_LOG.
  cfg.eventLogFile = overrides.eventLogFile ?? (env.HPG_EVENT_LOG || path.join(cfg.dataDir, 'events.log'));
  return cfg;
}

/** All secret values currently held by the process; used for log redaction. */
export function collectSecrets(cfg, memorySettings) {
  const s = [cfg.envKeys.anthropic, cfg.envKeys.openai, cfg.demoPassword, ...Object.values(memorySettings?.keys ?? {})];
  return s.filter((v) => typeof v === 'string' && v.length >= 6);
}
