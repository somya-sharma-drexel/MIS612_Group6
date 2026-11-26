// Local fake vendor servers for adapter tests. They check what the adapters SEND and return canned or Mock-generated replies.
// This proves the plumbing (request shape, parsing, errors, usage), NOT that the live APIs accept the requests.
import http from 'node:http';

export async function startFakeVendor(handler) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString('utf8');
    let body = null; try { body = JSON.parse(raw); } catch { /* not JSON */ }
    const rec = { method: req.method, path: req.url, headers: req.headers, body, raw };
    requests.push(rec);
    const out = await handler(rec, requests.length);
    if (out === 'destroy') return req.socket.destroy();
    if (out === 'hang') return; // never answers (timeout test)
    res.writeHead(out.status ?? 200, { 'content-type': 'application/json' });
    res.end(typeof out.body === 'string' ? out.body : JSON.stringify(out.body));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, requests, async close() { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); } };
}

/** Anthropic-shaped reply. */
export const claudeReply = (text, { input = 100, output = 50, stop = 'end_turn', content = null, extraUsage = {} } = {}) => ({
  status: 200, body: { id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: content ?? [{ type: 'text', text }], stop_reason: stop, usage: { input_tokens: input, output_tokens: output, ...extraUsage } },
});
export const claudeError = (status, type, message) => ({ status, body: { type: 'error', error: { type, message } } });

/** OpenAI Responses-shaped reply. */
export const openaiReply = (text, { input = 100, output = 50, status = 'completed', annotations = [], extraOutput = [] } = {}) => ({
  status: 200, body: { id: 'resp_test', object: 'response', status, error: null, incomplete_details: status === 'incomplete' ? { reason: 'max_output_tokens' } : null,
    output: [...extraOutput, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text, annotations }] }], usage: { input_tokens: input, output_tokens: output, total_tokens: input + output } },
});
export const openaiError = (status, code, message, type = 'invalid_request_error') => ({ status, body: { error: { message, type, code } } });

/** Rebuild the envelope an adapter received from its user message so Mock responders can play "the model". */
export function envelopeFromUserMessage(userJson) {
  const m = JSON.parse(userJson);
  return { run_id: 'R-0000', ...m, instruction_version: `KB-AGT-${String(m.step).padStart(2, '0')}-v1` };
}
