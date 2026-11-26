// Composition root. Wires the shared services once; later members register their steps here via
// orchestrator.registerStep(...) and mock responders via providers.mock.registerResponder(...).
import { Store } from './db/store.mjs';
import { loadKb } from './kb/loader.mjs';
import { createProviders } from './providers/index.mjs';
import { createLogger, createAuditLog } from './logging/index.mjs';
import { createEventLog } from './logging/events.mjs';
import { Orchestrator } from './orchestrator/index.mjs';
import { createAuth } from './auth/index.mjs';
import { collectSecrets } from './config/index.mjs';
import path from 'node:path';
import { createStep1, step1MockResponder } from './steps/step1/index.mjs';
import { loadLaborData } from './steps/step2/labor.mjs';
import { createStep2 } from './steps/step2/index.mjs';
import { step2MockResponder } from './steps/step2/mock.mjs';
import { createStep3 } from './steps/step3/index.mjs';
import { step3MockResponder } from './steps/step3/mock.mjs';
import { createStep4 } from './steps/step4/index.mjs';
import { step4MockResponder } from './steps/step4/mock.mjs';
import { createStep5 } from './steps/step5/index.mjs';
import { step5MockResponder } from './steps/step5/mock.mjs';

import { createStep6 } from './steps/step6/index.mjs';
import { step6MockResponder } from './steps/step6/mock.mjs';
import { createStep7 } from './steps/step7/index.mjs';
import { step7MockResponder } from './steps/step7/mock.mjs';
import { createStep8 } from './steps/step8/index.mjs';
import { step8MockResponder } from './steps/step8/mock.mjs';
import { createStep10, step10MockResponder } from './steps/step10/index.mjs';

// `blocks` selects which member blocks register their steps (default: every block built so far). Platform tests
// that exercise the bare Handoff A foundation with fake later steps pass blocks: ['M1'].
// `events` (tests only): { sink, file } injects where event sentences go. HPG_LOG=silent mutes them unless a test injects one.
export function createServices(config, { clock, blocks = ['M1', 'M2', 'M3', 'M1F'], events: injected = null } = {}) {
  const store = new Store(config.dbFile);
  const kb = loadKb(config.kbDir);
  const providers = createProviders(config, { kb });
  const logger = createLogger({ getSecrets: () => collectSecrets(config, providers.memory) });
  const audit = createAuditLog(store, logger);
  const events = createEventLog({
    file: injected ? (injected.file ?? null) : config.eventLogFile,
    sink: injected?.sink ?? console,
    silent: process.env.HPG_LOG === 'silent' && !injected,
    getSecrets: () => collectSecrets(config, providers.memory),
    clock: clock ?? (() => new Date()),
  });
  const orchestrator = new Orchestrator({ store, kb, providers, audit, logger, events, config, clock });
  const auth = createAuth({ store, config, clock });

  // ---- Member 1 block: Step 1 only ----
  providers.mock.registerResponder(1, step1MockResponder(kb));
  orchestrator.registerStep(createStep1());

  // ---- Member 2 block: Steps 2-5 (Market, Posting & Sourcing) ----
  const labor = loadLaborData(kb, { oewsDbFile: config.oewsDbFile ?? path.join(config.dataDir, 'oews.db') });
  if (blocks.includes('M2')) {
    providers.mock.registerResponder(2, step2MockResponder());
    orchestrator.registerStep(createStep2({ labor }));
    providers.mock.registerResponder(3, step3MockResponder());
    orchestrator.registerStep(createStep3());
    providers.mock.registerResponder(4, step4MockResponder());
    orchestrator.registerStep(createStep4());
    providers.mock.registerResponder(5, step5MockResponder());
    orchestrator.registerStep(createStep5());
  }
  // Member 3: Step 9 is a human-only state handled by the orchestrator, NOT a model call.
  if (blocks.includes('M3')) {
    if (!blocks.includes('M2')) throw new Error('Member 3 requires accepted Member 2 modules');
    for(const [step,def,responder] of [[6,createStep6(),step6MockResponder],[7,createStep7(),step7MockResponder],[8,createStep8(),step8MockResponder]]){
      providers.mock.registerResponder(step,responder);
      orchestrator.registerStep(def);
    }
  }
  // ---- Member 1 final block: Step 10 Package Assembler (needs every upstream block) ----
  if (blocks.includes('M1F')) {
    if (!blocks.includes('M2') || !blocks.includes('M3')) throw new Error('Step 10 requires the Member 2 and Member 3 blocks');
    providers.mock.registerResponder(10, step10MockResponder());
    orchestrator.registerStep(createStep10());
  }

  return { config, store, kb, providers, logger, events, audit, orchestrator, auth, labor };
}
