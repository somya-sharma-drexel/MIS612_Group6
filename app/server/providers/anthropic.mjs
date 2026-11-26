// Anthropic (Claude) adapter - Messages API over HTTPS (Section 24.2). No npm SDK: the spec's zero-external-package rule is
// binding, so this uses Node's built-in fetch. All Claude-specific request/response shapes live HERE and never reach the
// core contracts. Status: implemented, UNVERIFIED against the live API (Section 14A.8) - tested against a local fake server.
import { STEPS } from '../../contracts/index.mjs';
import { ProviderError } from './errors.mjs';
import { postJson, classifyHttpError } from './http.mjs';
import { buildPrompt } from './prompt.mjs';
import { extractJson, toIsoDate } from './json.mjs';

export const ANTHROPIC_VERSION = '2026-10-21';
export const ANTHROPIC_DEFAULT_MODEL = 'claude-opus-5-5';
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const MAX_CONTINUATIONS = 3; // pause_turn resumes (server-side tool loop limit)

/** Candidate sources from web search: citations carry the quote; search results carry the page age. */
function harvest(content, retrievedAt) {
  const ageByUrl = new Map();
  for (const b of content) {
    if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) for (const r of b.content) if (r?.url) ageByUrl.set(r.url, toIsoDate(r.page_age));
  }
  const seen = new Set(); const sources = [];
  for (const b of content) {
    if (b.type !== 'text' || !Array.isArray(b.citations)) continue;
    for (const c of b.citations) {
      if (!c?.url || !c.cited_text) continue;
      const k = `${c.url}|${c.cited_text}`;
      if (seen.has(k)) continue;
      seen.add(k);
      sources.push({ url: c.url, title: c.title ?? null, page_date: ageByUrl.get(c.url) ?? null, figure_or_quote: String(c.cited_text), retrieved_at: retrievedAt });
    }
  }
  return sources;
}

export function createAnthropicProvider({ kb, getKey, getModel, baseUrl = 'https://api.anthropic.com', timeoutMs = 240_000, maxTokens = 16_000, webSearchMaxUses = 5, fallbacks = true, fetchImpl }) {
  return {
    name: 'anthropic',
    verified: false,

    async call(envelope) {
      const key = getKey();
      if (!key) throw new ProviderError('NO_API_KEY', 'No anthropic API key is configured. Set ANTHROPIC_API_KEY in app/.env or enter your own key on the sign-in screen.', { retryable: false });
      const model = getModel();
      const { system, user } = buildPrompt(envelope, kb);
      const search = STEPS[envelope.step]?.web_search === true; // only Steps 2, 4, 5, 6, 7 may research (Section 10)
      const usage = { model, input_tokens: 0, output_tokens: 0 };
      const withUsage = (err) => { err.usage = { ...usage }; return err; };

      let useFallbacks = fallbacks;
      const acc = []; // assistant content accumulated across pause_turn resumes
      let messages = [{ role: 'user', content: user }];
      let last = null; let searches = 0;

      for (let turn = 0; turn <= MAX_CONTINUATIONS; turn++) {
        const body = {
          model, max_tokens: maxTokens, system, messages,
          ...(search ? { tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: webSearchMaxUses }] } : {}),
          ...(useFallbacks ? { fallbacks: 'default' } : {}),
        };
        const headers = { 'x-api-key': key, 'anthropic-version': ANTHROPIC_VERSION, ...(useFallbacks ? { 'anthropic-beta': FALLBACK_BETA } : {}) };
        let r;
        try { r = await postJson({ url: `${baseUrl}/v1/messages`, headers, body, timeoutMs, fetchImpl, vendor: 'anthropic' }); } catch (e) { throw withUsage(e); }
        if (!r.ok) {
          // The optional refusal-fallback beta may not be enabled for this organization: drop it once, never fail the step for it.
          if (useFallbacks && r.status === 400 && /anthropic-beta|fallbacks/i.test(r.json?.error?.message ?? r.text)) { useFallbacks = false; turn--; continue; }
          throw withUsage(classifyHttpError('anthropic', r));
        }
        const msg = r.json;
        if (!msg || !Array.isArray(msg.content)) throw withUsage(new ProviderError('PROVIDER_BAD_RESPONSE', 'The anthropic API returned an unreadable response.', { retryable: true }));
        const u = msg.usage ?? {};
        usage.input_tokens += (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
        usage.output_tokens += u.output_tokens ?? 0;
        searches += u.server_tool_use?.web_search_requests ?? 0;
        acc.push(...msg.content);
        last = msg;
        if (msg.stop_reason === 'pause_turn') { messages = [{ role: 'user', content: user }, { role: 'assistant', content: acc }]; continue; }
        break;
      }

      if (last.stop_reason === 'pause_turn') throw withUsage(new ProviderError('PROVIDER_PAUSED', 'The anthropic web-search loop did not finish within the allowed continuations.', { retryable: true }));
      if (last.stop_reason === 'refusal') throw withUsage(new ProviderError('PROVIDER_REFUSAL', `The anthropic model declined this request${last.stop_details?.category ? ` (${last.stop_details.category})` : ''}.`, { retryable: false }));

      const retrievedAt = new Date().toISOString();
      const texts = acc.filter((b) => b.type === 'text').map((b) => b.text ?? '');
      let output = null;
      for (let i = texts.length - 1; i >= 0 && !output; i--) output = extractJson(texts[i]);
      output ??= extractJson(texts.join('\n'));

      const meta = { instruction_version: envelope.instruction_version, model_id: model, vendor: 'anthropic', stop_reason: last.stop_reason, web_search_requests: searches };
      // Unparseable or cut-off text goes back raw: the orchestrator bills it and applies its schema-retry path (no repair of cut-offs).
      if (!output) return { response: texts.join('\n') || '', usage };
      return {
        response: {
          run_id: envelope.run_id, step: envelope.step, status: 'ok', output,
          flags_raised: [], escalations_raised: [], sources: search ? harvest(acc, retrievedAt) : [], questions_for_humans: [], agent_meta: meta,
        },
        usage,
      };
    },
  };
}
