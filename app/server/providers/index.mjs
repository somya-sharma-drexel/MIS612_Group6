// Provider registry + memory-only provider settings. Keys are held in this closure only (or come from the server environment):
// never persisted, never logged, never returned (publicView exposes booleans only). Each person runs the app locally with their
// own key (team decision), so there is no shared key or shared spend.
import { createMockProvider } from './mock.mjs';
import { createAnthropicProvider, ANTHROPIC_DEFAULT_MODEL } from './anthropic.mjs';
import { createOpenAIProvider } from './openai.mjs';

export const PROVIDER_NAMES = Object.freeze(['mock', 'anthropic', 'openai']);

export function createProviders(cfg, { kb, fetchImpl } = {}) {
  const memory = { provider: PROVIDER_NAMES.includes(cfg.provider) ? cfg.provider : 'mock', keys: {} };
  const keyFor = (n) => memory.keys[n] || cfg.envKeys[n] || '';
  const models = { anthropic: cfg.anthropicModel || ANTHROPIC_DEFAULT_MODEL, openai: cfg.openaiModel || '' };
  const mock = createMockProvider();
  const common = { kb, timeoutMs: cfg.providerTimeoutMs, fetchImpl };
  const adapters = {
    mock,
    anthropic: createAnthropicProvider({ ...common, getKey: () => keyFor('anthropic'), getModel: () => models.anthropic, baseUrl: cfg.anthropicBaseUrl, webSearchMaxUses: cfg.webSearchMaxUses }),
    openai: createOpenAIProvider({ ...common, getKey: () => keyFor('openai'), getModel: () => models.openai, baseUrl: cfg.openaiBaseUrl }),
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
      if (typeof key !== 'string' || key.trim().length < 8) { const e = new Error('Key looks invalid'); e.code = 'BAD_KEY'; throw e; }
      memory.keys[name] = key.trim();
    },
    clearKey(name) { delete memory.keys[name]; },
    publicView() {
      const k = (n) => ({ configured: !!keyFor(n), source: memory.keys[n] ? 'memory' : cfg.envKeys[n] ? 'environment' : null });
      return {
        provider: memory.provider,
        providers: PROVIDER_NAMES.map((n) => ({ name: n, verified: adapters[n].verified, implemented: true, model: n === 'mock' ? 'mock-1' : models[n] || null })),
        keys: { anthropic: k('anthropic'), openai: k('openai') },
        note: 'Keys you enter are memory-only and disappear when the server restarts. Real providers send the request details to the vendor; use fictional data only.',
      };
    },
  };
}
