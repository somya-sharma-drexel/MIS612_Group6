// Composition root. Wires the shared services once; later members register their steps here via
// orchestrator.registerStep(...) and mock responders via providers.mock.registerResponder(...).
import { Store } from './db/store.mjs';
import { loadKb } from './kb/loader.mjs';
import { createProviders } from './providers/index.mjs';
import { createLogger, createAuditLog } from './logging/index.mjs';
import { Orchestrator } from './orchestrator/index.mjs';
import { createAuth } from './auth/index.mjs';
import { collectSecrets } from './config/index.mjs';
import { createStep1, step1MockResponder } from './steps/step1/index.mjs';

export function createServices(config, { clock } = {}) {
  const store = new Store(config.dbFile);
  const kb = loadKb(config.kbDir);
  const providers = createProviders(config);
  const logger = createLogger({ getSecrets: () => collectSecrets(config, providers.memory) });
  const audit = createAuditLog(store, logger);
  const orchestrator = new Orchestrator({ store, kb, providers, audit, logger, config, clock });
  const auth = createAuth({ store, config, clock });

  // ---- Member 1 block: Step 1 only ----
  providers.mock.registerResponder(1, step1MockResponder(kb));
  orchestrator.registerStep(createStep1());
  // Members 2/3: register Steps 2-9 here (see docs/member-notes.md). Member 1 (final block): Step 10.

  return { config, store, kb, providers, logger, audit, orchestrator, auth };
}
