// Real-provider adapters (Anthropic, OpenAI) against local fake vendor servers. UNVERIFIED against the live APIs (Section 14A.8):
// these tests prove request shape, response parsing, error mapping, usage accounting and secret handling only.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { loadKb } from '../server/kb/loader.mjs';
import { APP_ROOT } from '../server/config/index.mjs';
import { buildRequestEnvelope } from '../contracts/index.mjs';
import { createAnthropicProvider, ANTHROPIC_VERSION } from '../server/providers/anthropic.mjs';
import { createOpenAIProvider } from '../server/providers/openai.mjs';
import { extractJson, toIsoDate } from '../server/providers/json.mjs';
import { classifyHttpError } from '../server/providers/http.mjs';
import { OUTPUT_RULES } from '../server/providers/prompt.mjs';
import { ProviderError } from '../server/providers/errors.mjs';
import { startFakeVendor, claudeReply, claudeError, openaiReply, openaiError } from './fake-vendor.mjs';
import { validRequest } from './helpers.mjs';

const kb = loadKb(path.join(APP_ROOT, 'kb'));
const KEY = 'sk-ant-api03-FAKEKEYFORTESTS1234567890';
const OKEY = 'sk-proj-FAKEOPENAIKEY1234567890abcdef';
const env = (step, over = {}) => buildRequestEnvelope({ run_id: 'R-0001', step, attempt: 1, revision: 1, request: validRequest(77), inputs: { hello: 'world' }, kb_refs: ['KB-REQ-v1'], instruction_version: `KB-AGT-${String(step).padStart(2, '0')}-v1`, ...over });
const anth = (vendor, o = {}) => createAnthropicProvider({ kb, getKey: () => KEY, getModel: () => 'claude-opus-5-5', baseUrl: vendor.url, timeoutMs: 3000, ...o });
const oai = (vendor, o = {}) => createOpenAIProvider({ kb, getKey: () => OKEY, getModel: () => 'test-model-1', baseUrl: vendor.url, timeoutMs: 3000, ...o });
const OBJ = { status: 'passed', missing_fields: [], flags: [], validated_request: null };
const rejects = async (p, code, retryable) => { try { await p; assert.fail('expected a ProviderError'); } catch (e) { assert.ok(e instanceof ProviderError, `${e}`); assert.equal(e.code, code); assert.equal(e.retryable, retryable, `${code} retryable`); return e; } };

test('JSON recovery (unit): fences, prose, nested braces and strings; cut-offs and arrays are not repaired', () => {
  assert.deepEqual(extractJson('{"a":1}'), { a: 1 });
  assert.deepEqual(extractJson('```json\n{"a":{"b":[1,2]}}\n```'), { a: { b: [1, 2] } });
  assert.deepEqual(extractJson('Here you go: {"a":"x } y","b":2} thanks'), { a: 'x } y', b: 2 });
  assert.deepEqual(extractJson('I will search. {not json} then {"ok":true}'), { ok: true });
  assert.equal(extractJson('{"a":1'), null, 'cut-off object');
  assert.equal(extractJson('[1,2,3]'), null); assert.equal(extractJson(''), null); assert.equal(extractJson(null), null);
  assert.equal(toIsoDate('April 30, 2025'), '2025-04-30'); assert.equal(toIsoDate('2025-04-30'), '2025-04-30'); assert.equal(toIsoDate('last week'), null); assert.equal(toIsoDate(null), null);
});

test('error classification (unit): auth, credit/quota, rate limit, model, bad request, outage', () => {
  const c = (status, json) => classifyHttpError('vendor', { status, json, text: JSON.stringify(json ?? {}) });
  assert.deepEqual([c(401, {}).code, c(401, {}).retryable], ['PROVIDER_AUTH_FAILED', false]);
  assert.equal(c(403, {}).code, 'PROVIDER_AUTH_FAILED');
  assert.equal(c(402, {}).code, 'PROVIDER_NO_CREDIT');
  assert.equal(c(400, { error: { message: 'Your credit balance is too low to access the API.' } }).code, 'PROVIDER_NO_CREDIT');
  assert.equal(c(429, { error: { code: 'credit_balance_exhausted', message: 'x' } }).code, 'PROVIDER_NO_CREDIT');
  assert.equal(c(429, { error: { code: 'insufficient_quota', message: 'x' } }).code, 'PROVIDER_NO_CREDIT');
  assert.equal(c(429, { error: { code: 'organization_spend_limit_exceeded', message: 'x' } }).code, 'PROVIDER_NO_CREDIT');
  assert.deepEqual([c(429, { error: { message: 'Rate limit reached for requests' } }).code, c(429, { error: { message: 'Rate limit reached for requests' } }).retryable], ['PROVIDER_RATE_LIMIT', true]);
  assert.equal(c(404, { error: { message: 'model: nope' } }).code, 'PROVIDER_MODEL_UNAVAILABLE');
  assert.deepEqual([c(400, { error: { message: 'bad shape' } }).code, c(400, { error: { message: 'bad shape' } }).retryable], ['PROVIDER_BAD_REQUEST', false]);
  for (const s of [500, 502, 503, 529]) assert.deepEqual([c(s, {}).code, c(s, {}).retryable], ['PROVIDER_UNAVAILABLE', true]);
  assert.equal(c(418, {}).code, 'PROVIDER_ERROR');
  const leak = c(400, { error: { message: 'Incorrect API key provided: sk-proj-abcdef123456 and Bearer abc.def.ghi123' } });
  assert.doesNotMatch(leak.message, /sk-proj|abc\.def/, 'vendor text is scrubbed of key-shaped strings');
});

test('Anthropic: request shape (headers, model, KB instruction, data-only user message, no sampling params) and response envelope', async () => {
  const v = await startFakeVendor(() => claudeReply(`Sure.\n\`\`\`json\n${JSON.stringify(OBJ)}\n\`\`\``, { input: 120, output: 40, extraUsage: { cache_read_input_tokens: 30 } }));
  try {
    const out = await anth(v).call(env(1));
    const r = v.requests[0];
    assert.equal(r.method, 'POST'); assert.equal(r.path, '/v1/messages');
    assert.equal(r.headers['x-api-key'], KEY); assert.equal(r.headers['anthropic-version'], ANTHROPIC_VERSION); assert.equal(ANTHROPIC_VERSION, '2026-10-21');
    assert.equal(r.body.model, 'claude-opus-5-5'); assert.ok(r.body.max_tokens >= 4096);
    for (const banned of ['temperature', 'top_p', 'top_k', 'thinking', 'tool_choice']) assert.ok(!(banned in r.body), `${banned} must not be sent`);
    assert.ok(r.body.system.includes(kb.get('KB-AGT-01-v1').content.instruction), 'system prompt = the versioned KB instruction');
    assert.ok(r.body.system.includes(OUTPUT_RULES));
    assert.equal(r.body.messages.length, 1); assert.equal(r.body.messages[0].role, 'user');
    const sent = JSON.parse(r.body.messages[0].content);
    assert.equal(sent.step, 1); assert.equal(sent.request.title, 'Marketing Analyst'); assert.deepEqual(sent.inputs, { hello: 'world' });
    assert.ok(!('tools' in r.body), 'Step 1 has no web search');
    assert.equal(r.body.fallbacks, 'default'); assert.equal(r.headers['anthropic-beta'], 'server-side-fallback-2026-07-01');
    assert.deepEqual(out.usage, { model: 'claude-opus-5-5', input_tokens: 150, output_tokens: 40 }, 'cache tokens count as input');
    assert.deepEqual(out.response.output, OBJ);
    assert.equal(out.response.agent_meta.vendor, 'anthropic'); assert.equal(out.response.agent_meta.instruction_version, 'KB-AGT-01-v1');
    assert.deepEqual(out.response.sources, []);
  } finally { await v.close(); }
});

test('Anthropic: web search tool only on the five research steps; a missing key is refused before any request', async () => {
  const v = await startFakeVendor(() => claudeReply(JSON.stringify({ ok: true })));
  try {
    for (const step of [2, 4, 5, 6, 7]) { await anth(v).call(env(step)); assert.deepEqual(v.requests.at(-1).body.tools, [{ type: 'web_search_20260209', name: 'web_search', max_uses: 5 }], `step ${step}`); }
    for (const step of [1, 3, 8, 10]) { await anth(v).call(env(step)); assert.ok(!('tools' in v.requests.at(-1).body), `step ${step} must not search`); }
    const n = v.requests.length;
    const e = await rejects(anth(v, { getKey: () => '' }).call(env(1)), 'NO_API_KEY', false);
    assert.equal(v.requests.length, n, 'no request without a key'); assert.doesNotMatch(e.message, /sk-/);
    await rejects(anth(v).call(env(1, { instruction_version: 'KB-AGT-99-v1' })), 'PROMPT_MISSING', false);
  } finally { await v.close(); }
});

test('Anthropic: pause_turn resumes with the accumulated assistant content; usage and searches add up; citations become source candidates', async () => {
  let n = 0;
  const v = await startFakeVendor(() => {
    n++;
    if (n === 1) return claudeReply('', { input: 200, output: 30, stop: 'pause_turn', extraUsage: { server_tool_use: { web_search_requests: 1 } },
      content: [{ type: 'server_tool_use', id: 'srv_1', name: 'web_search', input: { query: 'x' } }, { type: 'web_search_tool_result', tool_use_id: 'srv_1', content: [{ type: 'web_search_result', url: 'https://www.bls.gov/oes/x', title: 'OES', page_age: 'April 30, 2025', encrypted_content: 'abc' }] }] });
    return claudeReply('', { input: 300, output: 60, extraUsage: { server_tool_use: { web_search_requests: 1 } },
      content: [{ type: 'text', text: 'Found it. ' }, { type: 'text', text: JSON.stringify({ soc_code: '13-1161', job_ads: [], live_bls: null, notes: 'n' }), citations: [{ type: 'web_search_result_location', url: 'https://www.bls.gov/oes/x', title: 'OES', cited_text: 'Median annual wage $82,930' }] }] });
  });
  try {
    const out = await anth(v).call(env(2));
    assert.equal(v.requests.length, 2);
    const second = v.requests[1].body;
    assert.deepEqual(second.messages.map((m) => m.role), ['user', 'assistant']);
    assert.equal(second.messages[1].content[0].type, 'server_tool_use', 'the paused turn is re-sent so the server resumes it');
    assert.equal(second.messages.filter((m) => m.role === 'user' && typeof m.content === 'string' && /continue/i.test(m.content)).length, 0, 'no extra "continue" message');
    assert.deepEqual(out.usage, { model: 'claude-opus-5-5', input_tokens: 500, output_tokens: 90 });
    assert.equal(out.response.agent_meta.web_search_requests, 2);
    assert.equal(out.response.output.soc_code, '13-1161');
    assert.equal(out.response.sources.length, 1);
    assert.deepEqual({ url: out.response.sources[0].url, date: out.response.sources[0].page_date, quote: out.response.sources[0].figure_or_quote }, { url: 'https://www.bls.gov/oes/x', date: '2025-04-30', quote: 'Median annual wage $82,930' });
    assert.ok(out.response.sources[0].retrieved_at);
  } finally { await v.close(); }
  const stuck = await startFakeVendor(() => claudeReply('', { stop: 'pause_turn', content: [{ type: 'server_tool_use', id: 's', name: 'web_search', input: {} }] }));
  try { const e = await rejects(anth(stuck).call(env(2)), 'PROVIDER_PAUSED', true); assert.equal(e.usage.input_tokens, 400, 'usage from the 4 paused calls is still billed'); assert.equal(stuck.requests.length, 4); }
  finally { await stuck.close(); }
});

test('Anthropic: every HTTP failure maps to the right code and retry flag, and usage never leaks the key', async () => {
  const cases = [
    [claudeError(401, 'authentication_error', 'invalid x-api-key'), 'PROVIDER_AUTH_FAILED', false],
    [claudeError(402, 'billing_error', 'billing problem'), 'PROVIDER_NO_CREDIT', false],
    [claudeError(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.'), 'PROVIDER_NO_CREDIT', false],
    [claudeError(429, 'rate_limit_error', 'Number of request tokens has exceeded your per-minute rate limit'), 'PROVIDER_RATE_LIMIT', true],
    [claudeError(429, 'rate_limit_error', 'You have reached your specified workspace API usage limits.'), 'PROVIDER_NO_CREDIT', false],
    [claudeError(404, 'not_found_error', 'model: claude-nope'), 'PROVIDER_MODEL_UNAVAILABLE', false],
    [claudeError(400, 'invalid_request_error', 'messages: roles must alternate'), 'PROVIDER_BAD_REQUEST', false],
    [claudeError(500, 'api_error', 'internal'), 'PROVIDER_UNAVAILABLE', true],
    [claudeError(529, 'overloaded_error', 'Overloaded'), 'PROVIDER_UNAVAILABLE', true],
    [{ status: 200, body: '{"id":"x"}' }, 'PROVIDER_BAD_RESPONSE', true],
  ];
  for (const [reply, code, retryable] of cases) {
    const v = await startFakeVendor(() => reply);
    try { const e = await rejects(anth(v).call(env(1)), code, retryable); assert.ok(!e.message.includes(KEY)); } finally { await v.close(); }
  }
  const drop = await startFakeVendor(() => 'destroy'); try { await rejects(anth(drop).call(env(1)), 'PROVIDER_TRANSPORT', true); } finally { await drop.close(); }
  const slow = await startFakeVendor(() => 'hang'); try { await rejects(anth(slow, { timeoutMs: 150 }).call(env(1)), 'PROVIDER_TIMEOUT', true); } finally { await slow.close(); }
});

test('Anthropic: refusal, cut-off and unparseable replies; the optional fallback beta is dropped once if the org lacks it', async () => {
  const refuse = await startFakeVendor(() => claudeReply('', { input: 90, output: 5, stop: 'refusal', content: [] }));
  try { const e = await rejects(anth(refuse).call(env(1)), 'PROVIDER_REFUSAL', false); assert.equal(e.usage.input_tokens, 90); } finally { await refuse.close(); }

  const cut = await startFakeVendor(() => claudeReply('{"status":"passed","missing_fields":[', { stop: 'max_tokens', input: 70, output: 16000 }));
  try { const out = await anth(cut).call(env(1)); assert.equal(typeof out.response, 'string', 'returned raw so the orchestrator bills and schema-retries it'); assert.equal(out.usage.output_tokens, 16000); } finally { await cut.close(); }

  const junk = await startFakeVendor(() => claudeReply('I cannot produce JSON today.'));
  try { assert.equal(typeof (await anth(junk).call(env(1))).response, 'string'); } finally { await junk.close(); }

  let n = 0;
  const nobeta = await startFakeVendor((r) => (++n === 1 ? claudeError(400, 'invalid_request_error', 'Unexpected value(s) `server-side-fallback-2026-07-01` for the `anthropic-beta` header.') : claudeReply(JSON.stringify(OBJ))));
  try {
    const out = await anth(nobeta).call(env(1));
    assert.equal(nobeta.requests.length, 2); assert.equal(nobeta.requests[0].body.fallbacks, 'default');
    assert.ok(!('fallbacks' in nobeta.requests[1].body) && !nobeta.requests[1].headers['anthropic-beta'], 'second request carries no beta');
    assert.deepEqual(out.response.output, OBJ);
  } finally { await nobeta.close(); }
  const off = await startFakeVendor(() => claudeReply(JSON.stringify(OBJ)));
  try { await anth(off, { fallbacks: false }).call(env(1)); assert.ok(!('fallbacks' in off.requests[0].body)); } finally { await off.close(); }
});

test('OpenAI: request shape, JSON mode only without search, web_search tool on research steps, usage and citations', async () => {
  const v = await startFakeVendor(() => openaiReply(JSON.stringify(OBJ), { input: 80, output: 20 }));
  try {
    const out = await oai(v).call(env(1));
    const r = v.requests[0];
    assert.equal(r.path, '/v1/responses'); assert.equal(r.headers.authorization, `Bearer ${OKEY}`);
    assert.equal(r.body.model, 'test-model-1'); assert.equal(r.body.store, false); assert.ok(r.body.max_output_tokens >= 16);
    assert.ok(r.body.instructions.includes(kb.get('KB-AGT-01-v1').content.instruction)); assert.match(r.body.instructions, /JSON/, 'JSON mode requires the word JSON in context');
    assert.deepEqual(r.body.text, { format: { type: 'json_object' } }); assert.ok(!('tools' in r.body));
    assert.equal(JSON.parse(r.body.input).request.title, 'Marketing Analyst');
    for (const banned of ['temperature', 'top_p']) assert.ok(!(banned in r.body));
    assert.deepEqual(out.usage, { model: 'test-model-1', input_tokens: 80, output_tokens: 20 }); assert.deepEqual(out.response.output, OBJ);

    await oai(v).call(env(2));
    const s = v.requests.at(-1).body;
    assert.deepEqual(s.tools, [{ type: 'web_search' }]); assert.ok(!('text' in s), 'search and JSON mode are never combined');
  } finally { await v.close(); }
  const body = JSON.stringify({ soc_code: '13-1161', job_ads: [], live_bls: null, notes: 'n' });
  const cited = await startFakeVendor(() => openaiReply(body, { annotations: [{ type: 'url_citation', url: 'https://www.bls.gov/oes/x', title: 'OES', start_index: 1, end_index: 15 }], extraOutput: [{ type: 'web_search_call', id: 'ws_1', status: 'completed' }] }));
  try {
    const out = await oai(cited).call(env(2));
    assert.equal(out.response.sources.length, 1); assert.equal(out.response.sources[0].url, 'https://www.bls.gov/oes/x'); assert.equal(out.response.sources[0].figure_or_quote, body.slice(1, 15));
    assert.equal(out.response.agent_meta.web_search_calls, 1);
    const none = await oai(cited).call(env(1)); assert.deepEqual(none.response.sources, [], 'non-research steps never carry sources');
  } finally { await cited.close(); }
});

test('OpenAI: no key / no model refused before any request; errors, refusal, incomplete and failed responses', async () => {
  const v = await startFakeVendor(() => openaiReply(JSON.stringify(OBJ)));
  try {
    await rejects(oai(v, { getKey: () => '' }).call(env(1)), 'NO_API_KEY', false);
    const e = await rejects(oai(v, { getModel: () => '' }).call(env(1)), 'NO_MODEL_CONFIGURED', false); assert.match(e.message, /HPG_OPENAI_MODEL/);
    assert.equal(v.requests.length, 0);
  } finally { await v.close(); }
  const cases = [
    [openaiError(401, 'invalid_api_key', 'Incorrect API key provided: sk-proj-********abcd'), 'PROVIDER_AUTH_FAILED', false],
    [openaiError(429, 'credit_balance_exhausted', 'depleted', 'insufficient_quota'), 'PROVIDER_NO_CREDIT', false],
    [openaiError(429, 'organization_spend_limit_exceeded', 'limit'), 'PROVIDER_NO_CREDIT', false],
    [openaiError(429, null, 'Rate limit reached for requests', 'rate_limit_error'), 'PROVIDER_RATE_LIMIT', true],
    [openaiError(404, 'model_not_found', 'The model does not exist'), 'PROVIDER_MODEL_UNAVAILABLE', false],
    [openaiError(400, 'invalid_prompt', 'bad prompt'), 'PROVIDER_BAD_REQUEST', false],
    [openaiError(503, null, 'unavailable', 'server_error'), 'PROVIDER_UNAVAILABLE', true],
    [{ status: 200, body: { status: 'failed', output: [], error: { code: 'server_error' }, usage: { input_tokens: 40, output_tokens: 0 } } }, 'PROVIDER_ERROR', true],
    [{ status: 200, body: { output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'I cannot help with that' }] }], usage: { input_tokens: 40, output_tokens: 3 } } }, 'PROVIDER_REFUSAL', false],
  ];
  for (const [reply, code, retryable] of cases) {
    const x = await startFakeVendor(() => reply);
    try { const e = await rejects(oai(x).call(env(1)), code, retryable); assert.doesNotMatch(e.message, /sk-proj|FAKEOPENAIKEY/); } finally { await x.close(); }
  }
  const inc = await startFakeVendor(() => openaiReply('{"status":"pass', { status: 'incomplete', input: 60, output: 16000 }));
  try { const out = await oai(inc).call(env(1)); assert.equal(typeof out.response, 'string'); assert.equal(out.usage.output_tokens, 16000); } finally { await inc.close(); }
  const slow = await startFakeVendor(() => 'hang'); try { await rejects(oai(slow, { timeoutMs: 150 }).call(env(1)), 'PROVIDER_TIMEOUT', true); } finally { await slow.close(); }
});
