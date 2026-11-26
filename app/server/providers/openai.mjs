// OpenAI adapter - Responses API over HTTPS (Section 24.2). No npm SDK (zero-package rule). Vendor-specific shapes stay here.
// Endpoint/fields checked against OpenAI's published reference: POST /v1/responses, Bearer auth, `instructions`, `input`,
// `max_output_tokens`, `store`, `tools: [{type: "web_search"}]`, `text.format {type: "json_object"}`, output[] messages with
// output_text parts and url_citation annotations, refusal parts, usage.input_tokens/output_tokens.
// Status: implemented, UNVERIFIED against the live API (Section 14A.8). The model id is configuration (Decision O4): there is no
// built-in default because an unverified id must never be invented.
import { STEPS } from '../../contracts/index.mjs';
import { ProviderError } from './errors.mjs';
import { postJson, classifyHttpError } from './http.mjs';
import { buildPrompt } from './prompt.mjs';
import { extractJson } from './json.mjs';

export function createOpenAIProvider({ kb, getKey, getModel, baseUrl = 'https://api.openai.com', timeoutMs = 240_000, maxOutputTokens = 16_000, fetchImpl }) {
  return {
    name: 'openai',
    verified: false,

    async call(envelope) {
      const key = getKey();
      if (!key) throw new ProviderError('NO_API_KEY', 'No openai API key is configured. Set OPENAI_API_KEY in app/.env or enter your own key on the sign-in screen.', { retryable: false });
      const model = getModel();
      if (!model) throw new ProviderError('NO_MODEL_CONFIGURED', 'No OpenAI model is configured. Set HPG_OPENAI_MODEL to a model id available to your account (model ids are configuration, Decision O4).', { retryable: false });
      const { system, user } = buildPrompt(envelope, kb);
      const search = STEPS[envelope.step]?.web_search === true;
      const usage = { model, input_tokens: 0, output_tokens: 0 };
      const withUsage = (err) => { err.usage = { ...usage }; return err; };

      const body = {
        model, instructions: system, input: user, max_output_tokens: maxOutputTokens, store: false,
        // Web search and JSON mode are not documented as combinable, so they are never combined: searching steps rely on the
        // instruction + local JSON extraction; non-searching steps additionally ask for JSON mode ("JSON" appears in the rules).
        ...(search ? { tools: [{ type: 'web_search' }] } : { text: { format: { type: 'json_object' } } }),
      };
      let r;
      try { r = await postJson({ url: `${baseUrl}/v1/responses`, headers: { authorization: `Bearer ${key}` }, body, timeoutMs, fetchImpl, vendor: 'openai' }); } catch (e) { throw withUsage(e); }
      if (!r.ok) throw withUsage(classifyHttpError('openai', r));
      const res = r.json;
      if (!res || !Array.isArray(res.output)) throw withUsage(new ProviderError('PROVIDER_BAD_RESPONSE', 'The openai API returned an unreadable response.', { retryable: true }));
      usage.input_tokens += res.usage?.input_tokens ?? 0;
      usage.output_tokens += res.usage?.output_tokens ?? 0;
      if (res.status === 'failed' || res.error) throw withUsage(new ProviderError('PROVIDER_ERROR', `The openai response failed${res.error?.code ? ` (${String(res.error.code).slice(0, 60)})` : ''}.`, { retryable: true }));

      let text = ''; let refusal = null; const annotations = []; let searches = 0;
      for (const item of res.output) {
        if (item.type === 'web_search_call') searches++;
        if (item.type !== 'message' || !Array.isArray(item.content)) continue;
        for (const part of item.content) {
          if (part.type === 'refusal') refusal = part.refusal ?? 'declined';
          if (part.type === 'output_text') {
            const base = text.length; text += part.text ?? '';
            for (const a of part.annotations ?? []) if (a.type === 'url_citation' && a.url) annotations.push({ ...a, _base: base, _text: part.text ?? '' });
          }
        }
      }
      if (refusal) throw withUsage(new ProviderError('PROVIDER_REFUSAL', 'The openai model declined this request.', { retryable: false }));

      const output = extractJson(text);
      // Cut-off (incomplete: max_output_tokens) or unparseable text goes back raw: billed, schema-retried, never repaired.
      if (!output || res.status === 'incomplete') return { response: text, usage };

      const retrievedAt = new Date().toISOString(); const seen = new Set(); const sources = [];
      if (search) {
        for (const a of annotations) {
          const quote = a._text.slice(a.start_index ?? 0, a.end_index ?? 0).trim() || a.title || '';
          const k = `${a.url}|${quote}`;
          if (!quote || seen.has(k)) continue;
          seen.add(k); sources.push({ url: a.url, title: a.title ?? null, page_date: null, figure_or_quote: quote, retrieved_at: retrievedAt });
        }
      }
      return {
        response: {
          run_id: envelope.run_id, step: envelope.step, status: 'ok', output, flags_raised: [], escalations_raised: [], sources, questions_for_humans: [],
          agent_meta: { instruction_version: envelope.instruction_version, model_id: model, vendor: 'openai', status: res.status, web_search_calls: searches },
        },
        usage,
      };
    },
  };
}
