// Provider registry + memory-only provider settings. Keys are held in this closure only: never persisted, never
// logged, never returned (publicView exposes booleans only).
import { createMockProvider } from './mock.mjs';
import { createUnimplementedProvider } from './real.mjs';

export const PROVIDER_NAMES = Object.freeze(['mock', 'anthropic', 'openai']);

export function createProviders(cfg) {
  const memory = { provider: PROVIDER_NAMES.includes(cfg.provider) ? cfg.provider : 'mock', keys: {} };
  const keyFor = (n) => memory.keys[n] || cfg.envKeys[n] || '';
  const mock = createMockProvider();
  const adapters = {
    mock,
    anthropic: createUnimplementedProvider('anthropic', () => keyFor('anthropic')),
    openai: createUnimplementedProvider('openai', () => keyFor('openai')),
  };
  return {
    mock,
    memory, // exposed only to the redactor's secret collector (server-side)
    current: () => adapters[memory.provider],
    setProvider(name) {
      if (!PROVIDER_NAMES.includes(name)) { const e = new Error('Unknown provider'); e.code = 'BAD_PROVIDER'; throw e; }
      memory.provider = name;
    },
    setKey(name, key) {
      if (!['anthropic', 'openai'].includes(name)) { const e = new Error('Unknown provider'); e.code = 'BAD_PROVIDER'; throw e; }
      if (typeof key !== 'string' || key.length < 8) { const e = new Error('Key looks invalid'); e.code = 'BAD_KEY'; throw e; }
      memory.keys[name] = key;
    },
    clearKey(name) { delete memory.keys[name]; },
    publicView() {
      const k = (n) => ({ configured: !!keyFor(n), source: memory.keys[n] ? 'memory' : cfg.envKeys[n] ? 'environment' : null });
      return {
        provider: memory.provider,
        providers: PROVIDER_NAMES.map((n) => ({ name: n, verified: adapters[n].verified, implemented: n === 'mock' })),
        keys: { anthropic: k('anthropic'), openai: k('openai') },
        note: 'UI-entered keys are memory-only and disappear when the server restarts.',
      };
    },
  };
}
