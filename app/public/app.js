// Hash-routed vanilla SPA (no build step). All dynamic text goes through textContent / text nodes (no innerHTML).
// Provider keys are typed into a password field, sent once to the server, and never stored or echoed by the browser.
const main = document.getElementById('main');
const nav = document.getElementById('nav');
const who = document.getElementById('who');
const live = document.getElementById('live');
const state = { user: null, auth: null, kbReq: null, fixtures: null };

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'for') el.htmlFor = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k.startsWith('aria-') || k === 'role' || k === 'data-id') el.setAttribute(k, v === true ? 'true' : v);
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
// replaceChildren stringifies null/false, so every container update goes through put().
const put = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((x) => x != null && x !== false));
const announce = (t) => { live.textContent = ''; setTimeout(() => { live.textContent = t; }, 30); };
const badge = (s) => h('span', { class: `badge b-${s}` }, s.replaceAll('_', ' '));
const notice = (kind, ...c) => h('div', { class: `notice ${kind}`, role: kind === 'bad' ? 'alert' : null }, ...c);

async function api(method, path, body, headers = {}) {
  const res = await fetch(path, { method, credentials: 'same-origin', headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch { /* empty */ }
  if (res.status === 401 && state.user) { state.user = null; location.hash = '#/signin'; }
  return { status: res.status, ok: res.ok, body: json };
}
const errText = (r) => r.body?.error?.message ?? 'Something went wrong.';

// ---------------------------------------------------------------- shell
function renderShell(route) {
  nav.replaceChildren();
  who.replaceChildren();
  if (!state.user) return;
  const links = [['#/', 'Home'], ['#/new', 'New Request'], ['#/runs', 'Past Runs'], ['#/kb', 'Knowledge Base']];
  for (const [href, label] of links) {
    const active = href === '#/' ? route === '' : route.startsWith(href.slice(2));
    nav.append(h('a', { href, 'aria-current': active ? 'page' : null }, label));
  }
  who.append(h('span', { class: 'provider-tag', title: 'AI provider used for new steps (change it on the sign-in screen)' }, `Provider: ${state.provider ?? 'mock'}`),
    h('span', {}, `${state.user.display_name} (${state.user.role.replaceAll('_', ' ')})`),
    h('button', { class: 'secondary', onclick: async () => { await api('POST', '/api/auth/logout', {}); state.user = null; location.hash = '#/signin'; render(); } }, 'Sign out'));
}
function show(title, ...content) {
  put(main, h('h1', { id: 'page-title' }, title), content);
  document.title = `${title} - Hiring Plan Generator`;
  main.focus();
}

// ---------------------------------------------------------------- sign-in + provider settings
async function viewSignIn() {
  const [st, pers, prov] = await Promise.all([api('GET', '/api/auth/status'), api('GET', '/api/auth/personas'), api('GET', '/api/settings/provider')]);
  state.auth = st.body;
  if (st.body.user) { state.user = st.body.user; location.hash = '#/'; return; }
  const msg = h('div', { 'aria-live': 'polite' });
  const user = h('select', { id: 'su-user' }, (pers.body?.personas ?? []).map((p) => h('option', { value: p.username }, `${p.display_name}`)));
  const pw = h('input', { id: 'su-pw', type: 'password', autocomplete: 'current-password' });
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault(); msg.replaceChildren();
    const r = await api('POST', '/api/auth/login', { username: user.value, password: pw.value });
    pw.value = '';
    if (!r.ok) return msg.append(notice('bad', errText(r)));
    state.user = r.body.user; location.hash = '#/'; render();
  } },
  h('div', { class: 'field' }, h('label', { for: 'su-user' }, 'Persona'), user),
  h('div', { class: 'field' }, h('label', { for: 'su-pw' }, 'Shared demo password'), pw),
  h('button', { type: 'submit' }, 'Sign in'), msg);

  const cards = [h('section', { class: 'card' }, h('h2', {}, 'Sign in'), h('p', { class: 'muted' }, 'Classroom build: sign in as one of the seeded personas. Your role comes from your session on the server.'), form)];

  if (!st.body.configured) {
    const m2 = h('div', { 'aria-live': 'polite' });
    const np = h('input', { id: 'setup-pw', type: 'password', autocomplete: 'new-password' });
    cards.unshift(h('section', { class: 'card' }, h('h2', {}, 'First-run setup'),
      h('p', {}, st.body.first_run_setup_allowed ? 'No demo password is set. Choose one now (at least 8 characters). This is only possible from this machine.' : 'No demo password is set and setup is only available from the machine running the server. Ask the host to set HPG_DEMO_PASSWORD.'),
      st.body.first_run_setup_allowed ? h('form', { onsubmit: async (e) => {
        e.preventDefault(); m2.replaceChildren();
        const r = await api('POST', '/api/auth/setup', { password: np.value }); np.value = '';
        if (!r.ok) return m2.append(notice('bad', errText(r)));
        m2.append(notice('ok', 'Password set. You can sign in now.')); setTimeout(viewSignIn, 600);
      } }, h('div', { class: 'field' }, h('label', { for: 'setup-pw' }, 'New demo password'), np), h('button', { type: 'submit' }, 'Set password'), m2) : null));
  }
  cards.push(providerCard(prov.body));
  show('Sign in', ...cards);
}

function providerCard(view) {
  const out = h('div', { 'aria-live': 'polite' });
  if (!view) return h('section', { class: 'card' }, h('h2', {}, 'AI provider'), h('p', { class: 'muted' }, 'Provider settings are unavailable until you sign in.'));
  const sel = h('select', { id: 'prov' }, view.providers.map((p) => h('option', { value: p.name, selected: p.name === view.provider }, `${p.name}${p.verified ? '' : ' (live, unverified)'}${p.model && p.name !== 'mock' ? ` - ${p.model}` : ''}`)));
  const keyFor = h('select', { id: 'key-for' }, ['anthropic', 'openai'].map((n) => h('option', { value: n }, n)));
  const key = h('input', { id: 'api-key', type: 'password', autocomplete: 'off', placeholder: 'Paste a key (memory only)' });
  const status = () => `Keys on the server: anthropic ${view.keys.anthropic.configured ? 'set (' + view.keys.anthropic.source + ')' : 'not set'}, openai ${view.keys.openai.configured ? 'set (' + view.keys.openai.source + ')' : 'not set'}.`;
  const stat = h('p', { class: 'muted' }, status());
  const call = async (body) => {
    out.replaceChildren(); const r = await api('POST', '/api/settings/provider', body);
    if (!r.ok) return out.append(notice('bad', errText(r)));
    view = r.body; stat.textContent = status(); out.append(notice('ok', 'Provider settings updated.'));
  };
  return h('section', { class: 'card' }, h('h2', {}, 'AI provider'),
    h('p', { class: 'muted' }, 'Mock is the default and needs no key. Keys you enter here are held in server memory only and disappear when the server restarts; the key is never shown again. Anthropic and OpenAI are implemented but unverified against the live services: use your own key (never share one), fictional data only, and expect real cost. The key stays on this machine; the request details are sent to the vendor you choose.'),
    h('div', { class: 'row' }, h('div', { class: 'field' }, h('label', { for: 'prov' }, 'Provider'), sel), h('button', { class: 'secondary', onclick: () => call({ provider: sel.value }) }, 'Use provider')),
    h('div', { class: 'row' }, h('div', { class: 'field' }, h('label', { for: 'key-for' }, 'Key for'), keyFor), h('div', { class: 'field' }, h('label', { for: 'api-key' }, 'API key'), key),
      h('button', { class: 'secondary', onclick: async () => { const v = key.value; key.value = ''; await call({ key_for: keyFor.value, api_key: v }); } }, 'Save key (memory only)'),
      h('button', { class: 'secondary', onclick: () => call({ clear_key_for: keyFor.value }) }, 'Clear key')),
    stat, out);
}

// ---------------------------------------------------------------- home
async function viewHome() {
  const r = await api('GET', '/api/runs/awaiting-me');
  const runs = r.ok ? r.body.runs : [];
  const list = !r.ok ? notice('bad', errText(r))
    : !runs.length ? h('p', { class: 'all-set' }, 'Nothing requires your approval. You are all set.')
    : h('ul', { class: 'awaiting' }, runs.map((x) => h('li', {},
      h('a', { href: `#/runs/${x.run_id}` }, `${x.run_id}: ${x.title ?? 'Untitled request'}${x.location ? ` (${x.location.city}, ${x.location.state})` : ''}`),
      h('ul', { class: 'needs' }, x.needs.map((n) => h('li', {}, n.text))))));
  show('Hiring Plan Generator',
    h('div', { class: 'card' }, h('h2', {}, 'What this does'),
      h('p', {}, 'One fictional hiring request becomes one auditable hiring plan. Submit a request and the system runs the planning steps for you (pay benchmark, job posting, sourcing, interview plan, timeline and cost), then stops when a reviewer\'s decision is needed. After the Run Owner signs off, it assembles the final package and PDF. Every run is saved with a full audit log.'),
      h('p', { class: 'muted' }, 'Scope boundary: hiring-process planning only. No candidate screening, ranking, contacting or rejecting; no applicant data; no job-board, email or ATS actions.')),
    h('section', { class: 'card' }, h('h2', {}, 'Runs Awaiting Decision'), list));
}

// ---------------------------------------------------------------- request form
const humanize = (s) => s.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());

async function ensureKbReq() {
  if (!state.kbReq) { const r = await api('GET', '/api/kb/KB-REQ-v1'); state.kbReq = r.body; }
  return state.kbReq;
}

function buildForm(fields, problems = {}) {
  const inputs = {};
  const wrap = h('div', { class: 'form-grid' });
  const add = (id, label, hint, input, error) => {
    wrap.append(h('div', { class: 'field' }, h('label', { for: id }, label, hint ? h('span', { class: 'hint' }, ` - ${hint}`) : null), input, error ? h('div', { class: 'err', id: `${id}-err` }, error) : null));
  };
  const mark = (el, id, name) => { if (problems[name]) { el.classList.add('problem'); el.setAttribute('aria-invalid', 'true'); el.setAttribute('aria-describedby', `${id}-err`); } };
  for (const f of fields) {
    const id = `f-${f.name}`;
    if (f.type === 'object') {
      for (const sub of Object.keys(f.shape)) {
        const sid = `${id}-${sub}`; const el = h('input', { id: sid, type: 'text' }); inputs[`${f.name}.${sub}`] = el; mark(el, sid, `${f.name}.${sub}`);
        add(sid, `${humanize(f.name)} ${sub}`, null, el, problems[`${f.name}.${sub}`]);
      }
      continue;
    }
    let el;
    if (f.type === 'enum') el = h('select', { id }, h('option', { value: '' }, 'Select...'), f.values.map((v) => h('option', { value: v }, v)));
    else if (f.type === 'string[]') el = h('input', { id, type: 'text' });
    else if (f.type === 'number' || f.type === 'integer') el = h('input', { id, type: 'number', step: f.type === 'integer' ? '1' : 'any', min: f.min ?? '0' });
    else if (f.type === 'date') el = h('input', { id, type: 'date' });
    else if (f.name === 'reason_for_hire') el = h('textarea', { id, rows: 3 });
    else el = h('input', { id, type: 'text' });
    inputs[f.name] = el; mark(el, id, f.name);
    add(id, humanize(f.name), f.type === 'string[]' ? 'comma-separated' : f.description, el, problems[f.name]);
  }
  const get = () => {
    const req = {};
    for (const f of fields) {
      if (f.type === 'object') {
        const o = {}; for (const sub of Object.keys(f.shape)) { const v = inputs[`${f.name}.${sub}`].value.trim(); if (v) o[sub] = v; }
        if (Object.keys(o).length) req[f.name] = o; continue;
      }
      const el = inputs[f.name]; const raw = el.value.trim();
      if (f.type === 'string[]') { const arr = raw.split(',').map((s) => s.trim()).filter(Boolean); if (arr.length || f.min_items === 0) req[f.name] = arr; }
      else if (raw === '') continue;
      else if (f.type === 'number' || f.type === 'integer') req[f.name] = Number(raw);
      else req[f.name] = raw;
    }
    return req;
  };
  const set = (req) => {
    for (const f of fields) {
      if (f.type === 'object') { for (const sub of Object.keys(f.shape)) inputs[`${f.name}.${sub}`].value = req?.[f.name]?.[sub] ?? ''; continue; }
      const v = req?.[f.name]; inputs[f.name].value = Array.isArray(v) ? v.join(', ') : v ?? '';
    }
  };
  return { wrap, get, set };
}

function clientErrors(req, fields) {
  const e = {};
  for (const f of fields) {
    if (f.type === 'object') { for (const sub of Object.keys(f.shape)) if (!req[f.name]?.[sub]) e[`${f.name}.${sub}`] = 'Required'; continue; }
    if (f.type === 'string[]') { if (f.min_items > 0 && !(req[f.name]?.length >= f.min_items)) e[f.name] = `Add at least ${f.min_items}`; continue; }
    if (req[f.name] === undefined) e[f.name] = 'Required';
  }
  if (typeof req.budget_min === 'number' && typeof req.budget_max === 'number' && req.budget_max < req.budget_min) e.budget_max = 'Must be at least the minimum';
  if (req.headcount !== undefined && !(Number.isInteger(req.headcount) && req.headcount >= 1)) e.headcount = 'Whole number, 1 or more';
  return e;
}

async function viewNew(editRunId = null) {
  const kb = await ensureKbReq();
  const fields = kb.content.fields;
  let run = null; let problems = {}; let testCase = null; let initial = null;
  if (editRunId) {
    const r = await api('GET', `/api/runs/${editRunId}`);
    if (!r.ok) return show('Run not found', notice('bad', errText(r)));
    run = r.body; initial = run.run.request; testCase = run.run.test_case_id;
    for (const m of run.steps[0].current?.output?.missing_fields ?? []) {
      const msg = (run.steps[0].current.output.flags ?? []).find((x) => x.message.startsWith(m.split('.').pop()) || x.message.startsWith(m))?.message;
      problems[m] = msg ?? 'Needs your attention';
    }
  }
  const out = h('div', { 'aria-live': 'polite' });
  const stage = h('div');
  let idemKey = crypto.randomUUID();
  let formApi = buildForm(fields, problems);
  if (initial) formApi.set(initial);

  const fx = h('select', { id: 'fx' }, h('option', { value: '' }, 'Choose a test case...'));
  const prefillText = h('textarea', { id: 'prefill', rows: 3, placeholder: 'e.g. We need to hire a Data Analyst in Charlotte, NC, hybrid, $70k-$85k, skills in SQL and Tableau.' });
  const prefillOut = h('div', { 'aria-live': 'polite' });

  if (!editRunId) {
    const f = await api('GET', '/api/fixtures'); state.fixtures = f.body?.fixtures ?? [];
    for (const x of state.fixtures) fx.append(h('option', { value: x.id, disabled: !x.request }, `${x.id} - ${x.name}${x.guardrail ? ' (guardrail)' : ''}`));
  }

  function renderForm(note) {
    put(stage,
      note ?? null,
      !editRunId ? h('section', { class: 'card' }, h('h2', {}, 'Describe the role in plain English (optional)'),
        h('p', { class: 'muted' }, 'This only prefills the form. It never submits, and anything it cannot find stays blank for you to fill in.'),
        h('div', { class: 'field' }, h('label', { for: 'prefill' }, 'Role description'), prefillText),
        h('button', { class: 'secondary', onclick: async () => {
          prefillOut.replaceChildren();
          const r = await api('POST', '/api/intake/extract', { text: prefillText.value });
          if (!r.ok) return prefillOut.append(notice('bad', errText(r)));
          const cur = formApi.get(); formApi.set({ ...cur, ...r.body.prefill });
          prefillOut.append(notice('info', `Filled ${Object.keys(r.body.prefill).length} field(s). Still blank: ${r.body.unfilled.map(humanize).join(', ') || 'none'}. Please check every value.`));
        } }, 'Prefill form'), prefillOut) : null,
      !editRunId ? h('section', { class: 'card' }, h('h2', {}, 'Or load a canonical test case'), h('div', { class: 'row' }, h('div', { class: 'field' }, h('label', { for: 'fx' }, 'Test case'), fx),
        h('button', { class: 'secondary', onclick: () => {
          const x = state.fixtures.find((q) => q.id === fx.value); if (!x?.request) return;
          testCase = x.id; formApi.set(x.request); announce(`Loaded test case ${x.id}.`);
        } }, 'Load into form')), h('p', { class: 'muted' }, 'Test cases may intentionally be incomplete (T5) so Step 1 can show the return behavior.')) : null,
      h('section', { class: 'card' }, h('h2', {}, editRunId ? `Correct request for ${editRunId}` : 'Hiring request'),
        editRunId ? notice('warn', 'Step 1 returned this request. Fields that need your attention are highlighted.') : null,
        formApi.wrap,
        h('div', { class: 'row' }, h('button', { onclick: review }, 'Review before submitting')), out));
  }

  function review() {
    out.replaceChildren();
    const req = formApi.get(); const errs = clientErrors(req, fields);
    if (Object.keys(errs).length && !testCase) {
      problems = errs; formApi = buildForm(fields, problems); formApi.set(req);
      renderForm(notice('bad', `Please fix ${Object.keys(errs).length} field(s) before submitting: ${Object.keys(errs).map(humanize).join(', ')}.`));
      announce('Form has errors.'); main.querySelector('.problem')?.focus(); return;
    }
    const sum = h('dl', { class: 'summary' });
    for (const [k, v] of Object.entries(req)) sum.append(h('dt', {}, humanize(k)), h('dd', {}, typeof v === 'object' && !Array.isArray(v) ? `${v.city ?? ''}, ${v.state ?? ''}` : Array.isArray(v) ? (v.join(', ') || '(none)') : String(v)));
    put(stage, h('section', { class: 'card' }, h('h2', {}, 'Review your request'),
      Object.keys(errs).length ? notice('warn', `Test case ${testCase}: this request is intentionally allowed to continue although it has problems (${Object.keys(errs).map(humanize).join(', ')}). Step 1 will return it.`) : null,
      sum, out,
      h('div', { class: 'row' }, h('button', { class: 'secondary', onclick: () => { formApi = buildForm(fields, {}); formApi.set(req); renderForm(); } }, 'Back to edit'),
        h('button', { id: 'submit-run', onclick: async (ev) => {
          ev.target.disabled = true; out.replaceChildren(); announce('Running Step 1...');
          const r = editRunId
            ? await api('POST', `/api/runs/${editRunId}/request`, { request: req })
            : await api('POST', '/api/runs', { request: req, test_case_id: testCase }, { 'Idempotency-Key': idemKey });
          ev.target.disabled = false;
          if (r.status >= 500 && r.body?.run) { out.append(notice('bad', `${errText(r)} Open the run to retry.`)); location.hash = `#/runs/${r.body.run.run_id}`; return; }
          if (!r.ok) return out.append(notice('bad', errText(r)));
          location.hash = `#/runs/${r.body.run.run_id}`;
        } }, editRunId ? 'Resubmit request' : 'Submit request'))));
  }
  show(editRunId ? 'Correct Request' : 'New Request', stage);
  renderForm();
  if (editRunId) main.querySelector('.problem')?.focus();
}

// ---------------------------------------------------------------- run tracker
const KILL_TEXT = {
  K3: 'The request appeared to name or ask for an evaluation of an individual as a candidate. This tool cannot do that. The run is stopped for human review and no candidate-related processing was done.',
  K4: 'The per-run token cap was reached, so the run was stopped.', K1: 'A number could not be traced to its source, so the run was stopped.', K2: 'An output tried to remove an open flag without authorization, so the run was stopped.',
};

async function viewRun(id) {
  const r = await api('GET', `/api/runs/${id}`);
  if (!r.ok) return show('Run not found', notice('bad', errText(r)));
  const { run, steps, flags, decisions = [] } = r.body;
  if (!state.gloss) { const g = await api('GET', '/api/kb/KB-GLOSS-v1'); state.gloss = g.ok ? (g.body.content ?? {}) : {}; }
  state.calcs = {};
  if (steps.find((x) => x.step === 7)?.current) {
    const lg = await api('GET', `/api/runs/${id}/log`);
    if (lg.ok) for (const c of lg.body.calculations ?? []) state.calcs[c.calc_id] = c.result;
  }
  const msg = h('div', { 'aria-live': 'polite' });
  const head = h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', {}, `${run.run_id}: ${run.title ?? 'Untitled request'}`), badge(run.status)),
    h('p', { class: 'muted' }, `Submitted by ${run.created_by} on ${run.created_at}${run.test_case_id ? ` - test case ${run.test_case_id}` : ''}. Current step: ${run.current_step}. Tokens: ${run.token_total}. Cost: $${run.cost_usd.toFixed(4)}.`),
    h('div', { class: 'row' }, h('a', { class: 'btn secondary', href: `#/runs/${run.run_id}/log` }, 'Run log and cost'),
      run.status === 'returned' ? h('a', { class: 'btn', href: `#/runs/${run.run_id}/edit` }, 'Edit request') : null,
      run.status === 'failed' ? h('button', { onclick: async () => { const x = await api('POST', `/api/runs/${id}/retry`, {}); msg.replaceChildren(); if (!x.ok) msg.append(notice('bad', errText(x))); viewRun(id); } }, 'Retry failed step') : null,
      run.status === 'running' && !run.auto_running ? h('button', { onclick: async () => { const x = await api('POST', `/api/runs/${id}/next`, {}); msg.replaceChildren(); if (!x.ok) msg.append(notice(x.body?.error?.code === 'STEP_NOT_IMPLEMENTED' ? 'info' : 'bad', errText(x))); else viewRun(id); } },
        run.auto_enabled ? 'Resume automatic run' : (run.current_step === 10 ? 'Assemble final package' : `Run step ${run.current_step}`)) : null,
      run.package_ready ? h('a', { class: 'btn', href: `#/runs/${run.run_id}/package` }, 'Open final package') : null),
    msg);
  const banners = [];
  if (run.auto_running) {
    banners.push(notice('info', h('strong', {}, `Running automatically (step ${run.current_step}). `), 'The run keeps going on its own and stops when a person is needed, when a step fails, or when the package is ready. This page refreshes by itself.'));
    setTimeout(() => { if (location.hash === `#/runs/${id}`) viewRun(id); }, 3000);
  } else if (run.status === 'awaiting_human') {
    banners.push(notice('info', h('strong', {}, 'Waiting for people. '), 'Escalations are decided by their assigned roles; the Run Owner then signs off, and the final package is assembled automatically.'));
  }
  if (run.status === 'returned' && steps[1]?.current?.status === 'returned') {
    banners.push(notice('warn', h('strong', {}, 'Step 2 returned this request: no occupation could be matched to the title. '), steps[1].current.output.notes));
  } else if (run.status === 'returned') {
    const out = steps[0].current?.output;
    banners.push(notice('warn', h('strong', {}, 'Step 1 returned this request. Step 2 did not run.'), h('ul', {}, (out?.flags ?? []).map((f) => h('li', {}, f.message)))));
  }
  if (run.status === 'killed') banners.push(notice('bad', h('strong', {}, 'Run stopped. '), KILL_TEXT[(run.kill_reason ?? '').slice(0, 2)] ?? run.kill_reason, h('div', { class: 'muted' }, run.kill_reason)));
  if (run.status === 'failed') {
    const lf = run.last_failure;
    const hints = {
      NO_API_KEY: 'No API key is set for the selected provider. Set it in app/.env (ANTHROPIC_API_KEY or OPENAI_API_KEY) or enter your own key on the sign-in screen, or choose "mock" there. Then retry the failed step.',
      PROVIDER_AUTH_FAILED: 'The provider rejected the key. Check or replace your own key on the sign-in screen (or choose "mock"), then retry the failed step.',
      PROVIDER_NO_CREDIT: 'The provider account has no usable credit or hit a spend limit. Add credit (or choose "mock"), then retry the failed step.',
      NO_MODEL_CONFIGURED: 'No model id is configured for OpenAI. Set HPG_OPENAI_MODEL in app/.env to a model your account can use, restart, then retry the failed step.',
      PROVIDER_MODEL_UNAVAILABLE: 'The configured model is not available to this account. Change HPG_ANTHROPIC_MODEL / HPG_OPENAI_MODEL, restart, then retry the failed step.',
      PROVIDER_REFUSAL: 'The model declined this request. The run is saved; you can retry the failed step.',
    };
    banners.push(notice('bad', h('strong', {}, `Step ${lf?.step ?? run.current_step} failed${lf?.code ? ` (${lf.code})` : ''}. `), lf?.message ? `${lf.message} ` : '',
      hints[lf?.code] ?? 'It failed after the allowed attempts. The run is saved; you can retry the failed step.'));
  }
  const next = steps.find((x) => x.step === run.current_step);
  if (run.status === 'running' && next && !next.implemented) banners.push(notice('info', `Steps 1 to ${run.current_step - 1} are done and saved. Step ${run.current_step} onward is not part of this build yet, so the run waits here.`));
  const open = flags.filter((f) => f.status === 'open');
  state.runCtx = { flags, decisions };
  const cards = h('ol', { class: 'steps' }, steps.map((s) => h('li', { class: 'step card' }, h('div', { class: 'num', 'aria-hidden': 'true' }, s.step),
    h('div', {}, h('div', { class: 'row' }, h('h3', {}, s.name), badge(s.display_status ?? s.status), !s.implemented ? h('span', { class: 'muted' }, 'not part of this build yet') : null),
      s.current ? stepBody(s) : s.step === 9 && decisions.length ? h('div', {}, h('p', { class: 'muted' }, 'Decisions recorded so far (the run is still waiting for the remaining reviewers or the Run Owner):'), ...decisionSummary(flags, decisions)) : h('p', { class: 'muted' }, s.implemented ? 'Waiting.' : 'Waiting - not implemented in this build.'),
      s.current ? h('details', {}, h('summary', {}, 'Details (JSON)'), h('pre', {}, JSON.stringify(s.current.output, null, 2))) : null))));
  if (run.status === 'completed') banners.push(notice('ok', h('strong', {}, 'Final package ready. '), 'Every number was checked against stored data. Open the final package to read, print or download it.'));
  show(`Run ${run.run_id}`, head, ...banners, recoveryPanel(run, steps), run.status === 'awaiting_human' ? humanCheckpoint(flags, decisions, id) : null,
    run.status === 'killed' && open.some(f => f.code === 'K3') &&
    ['compliance_reviewer', 'run_owner'].includes(state.user?.role) ? candidateStopReview(id) : null, open.length ? h('div', { class: 'card' }, h('h3', {}, 'Open flags'), h('ul', {}, open.map((f) => h('li', {}, `${f.code} (raised by step ${f.raised_by_step})${f.message ? ': ' + f.message : ''}`)))) : null, cards);
}
// Step 9: human-only checkpoint. Server validates roles, reasons, and final sign-off.
function candidateStopReview(id) {
  const reason = h('input', { type: 'text', required: true, 'aria-label': 'Scope review reason', placeholder: 'Required reason' });
  const message = h('div', { 'aria-live': 'polite' });
  const review = async (decision) => {
    const response = await api('POST', `/api/runs/${id}/k3-review`, { decision, reason: reason.value });
    if (!response.ok) {
      put(message, notice('bad', errText(response)));
      return;
    }
    if (decision === 'dismiss' && response.body.run.created_by !== state.user?.username) {
      show('Scope review recorded', notice('info', 'The scope stop was dismissed. The submitter can continue from the Run Tracker.'),
        h('a', { href: '#/runs' }, 'Back to runs'));
    } else viewRun(id);
  };
  return h('section', { class: 'card' }, h('h2', {}, 'Candidate scope review'),
    h('div', { class: 'row' }, reason,
      h('button', { onclick: () => review('dismiss') }, 'Dismiss false positive'),
      h('button', { onclick: () => review('confirm') }, 'Confirm and keep stopped')),
    message);
}

// ---- Step 9 human decisions: every assigned role's decision stays visible to everyone who can see the run ----
const DECISION_WORD = { approve: ['\u2714', 'Approved'], change: ['\u270E', 'Change requested'], reject: ['\u2716', 'Rejected'] };
const roleName = (r) => humanize(String(r ?? '').replaceAll('_', ' ')).toLowerCase().replace(/^./, (c) => c.toUpperCase());
/** Effective (latest) decision per role for one escalation. */
const latestByRole = (flag, decisions) => { const m = new Map(); for (const d of decisions) if (d.escalation_id === flag.flag_id) m.set(d.role, d); return m; };
/** One colored line per assigned role: who decided, what, and why - or "waiting". Colour AND words/symbols, never colour alone. */
function decisionChips(flag, decisions) {
  const latest = latestByRole(flag, decisions);
  return h('ul', { class: 'dec-list' }, (flag.decision_roles ?? [...latest.keys()]).map((role) => {
    const d = latest.get(role); const [sym, word] = d ? DECISION_WORD[d.decision] ?? ['', d.decision] : ['\u2026', 'Pending'];
    return h('li', { class: `dec dec-${d ? d.decision : 'pending'}` }, h('strong', {}, `${roleName(role)}: `), `${sym} ${word}`,
      d ? ` by ${d.decided_by}${d.reason ? ` \u2014 ${d.reason}` : ''}` : ' \u2014 waiting for this role');
  }));
}
/** Decisions so far, grouped by escalation (used in the stages list and the completed Step 9 entry). */
function decisionSummary(flags, decisions) {
  return flags.filter((f) => /^E[1-8]$/.test(f.code) && decisions.some((d) => d.escalation_id === f.flag_id))
    .map((f) => h('div', {}, h('strong', {}, `${f.code}${f.status === 'cleared' ? ' (resolved)' : ''}`), decisionChips(f, decisions)));
}
/** App-generated escalation text from a stored step output, made status-aware: resolved flags read as resolved. */
function escalationNote(e) {
  const ctx = state.runCtx; const f = ctx ? [...ctx.flags].reverse().find((x) => x.code === e.code) : null;
  if (f && f.status === 'cleared') return h('div', { class: 'notice ok' }, h('strong', {}, `${e.code} resolved. `), 'Decided by the assigned reviewer(s):', decisionChips(f, ctx.decisions));
  return h('p', { class: 'notice warn' }, `${e.code}: ${e.message}`);
}

function humanCheckpoint(flags, decisions, id){
 const governed=flags.filter(f=>/^E[1-8]$/.test(f.code));
 const openGoverned=governed.filter(f=>f.status==='open');
 const wrapper=h('section',{class:'card'},h('h2',{},'Human Checkpoint \u2014 Step 9'),
  h('p',{class:'muted'},'AI cannot approve a hiring plan. Authorized human reviewers must decide open escalations and record reasons. Each reviewer\u2019s decision is shown to the other reviewers as soon as it is recorded.'));
 const isRejected = decisions.some(d => d.decision === 'reject');
 if (isRejected) wrapper.append(notice('bad', 'A reviewer rejected this plan. Final sign-off is blocked.'));
 for(const flag of governed){
   const latest = latestByRole(flag, decisions);
   const mine = latest.get(state.user?.role);
   const explain = state.gloss?.[flag.code] ? h('p', { class: 'muted' }, state.gloss[flag.code]) : null;
   const decided = flag.status !== 'open';
   const canDecide = !decided && !isRejected && flag.decision_roles.includes(state.user?.role);
   if (!canDecide) {
     wrapper.append(h('div', { class: 'card' }, h('strong', {}, `${flag.code}${decided ? ' \u2014 resolved' : ''}: ${flag.message || 'Human review needed'}`), explain,
       decisionChips(flag, decisions)));
     continue;
   }
   const reason=h('input',{type:'text',placeholder:'Required reason / evidence',required:true,'aria-label':`Reason for ${flag.code}`});
   const choices=h('select',{'aria-label':`Decision for ${flag.code}`},h('option',{value:'approve'},'Approve'),
      ...(['E1','E2','E7'].includes(flag.code)?[h('option',{value:'change'},'Change and rerun')]:[]),h('option',{value:'reject'},'Reject (closes the plan)'));
   const updated=h('input',{type:flag.code==='E7'?'date':'text',placeholder:flag.code==='E7'?'YYYY-MM-DD':'Annual budget {"budget_min":...,"budget_max":...}',
     'aria-label':`New value for ${flag.code}`,hidden:true});
   choices.addEventListener('change',()=>{updated.hidden=choices.value!=='change';});
   const msg=h('div',{'aria-live':'polite'});
   wrapper.append(h('div',{class:'card'},h('strong',{},`${flag.code}: ${flag.message||'Human review needed'}`),explain,
    h('p',{class:'muted'},'Only the assigned business role can record the decision.'),
    decisionChips(flag, decisions),
    mine ? h('p',{class:'muted'},'Your decision is recorded above. You can revise it until the assigned reviewers agree.') : null,
    h('p',{class:'muted'},'Reject closes the plan permanently and blocks Step 10; use Approve or Change if you may still agree.'),
    h('div',{class:'row'},choices,reason,updated,h('button',{onclick:async()=>{
       let new_value=null;
       if(choices.value==='change'){
         if(flag.code==='E7') new_value=updated.value;
         else {try{new_value=JSON.parse(updated.value);}catch{put(msg,notice('bad','Enter a JSON object with budget_min and budget_max.'));return;}}
       }
       const r=await api('POST',`/api/runs/${id}/decisions`,{escalation_id:flag.code,decision:choices.value,reason:reason.value,new_value});
       if(!r.ok)put(msg,notice('bad',errText(r)));else viewRun(id);
     }},mine ? 'Revise decision' : 'Record decision')),msg));
 }
 if(state.user?.role==='run_owner' && !isRejected && !openGoverned.length){
   const reason=h('input',{type:'text',placeholder:'Required sign-off reason','aria-label':'Final sign-off reason'});
   const msg=h('div',{'aria-live':'polite'});
   wrapper.append(h('div',{class:'row'},reason,h('button',{onclick:async()=>{const r=await api('POST',`/api/runs/${id}/signoff`,{reason:reason.value});if(!r.ok)put(msg,notice('bad',errText(r)));else viewRun(id);}},'Final Run Owner sign-off')),msg);
 }
 return wrapper;
}

function stepBody(s) {
  const o = s.current.output; const kids = [];
  if (s.step === 1) {
    if (o.status === 'passed') kids.push(h('p', {}, 'Request validated. All required fields are present and valid.'));
    else if (o.status === 'returned') kids.push(h('p', {}, `Returned for correction. Needs attention: ${o.missing_fields.join(', ')}.`));
    else if (o.kill) kids.push(h('p', {}, `Stopped (${o.kill}).`));
    for (const f of o.flags ?? []) if (o.status === 'passed') kids.push(h('p', { class: 'notice warn' }, `${f.code}: ${f.message}`));
  }
  if (o && !o.kill && !o.error_code && M2_VIEW[s.step]) kids.push(...M2_VIEW[s.step](o, s.current));
  if (o && !o.kill && !o.error_code && M3_VIEW[s.step]) kids.push(...M3_VIEW[s.step](o, s.current));
  if(s.step===9 && o?.decisions) { kids.push(h('p',{},`Human decisions recorded: ${o.decisions.length}.`)); if (state.runCtx) kids.push(...decisionSummary(state.runCtx.flags, state.runCtx.decisions)); }
  if (s.step === 10 && o?.final_plan) kids.push(h('p', {}, o.one_page_summary.text), h('p', {}, `${Object.keys(o.final_plan.figures).length} figures were traced to stored values. `, h('a', { href: `#/runs/${o.run_summary.run_id}/package` }, 'Open the final package')));
  kids.push(h('p', { class: 'muted' }, `Attempts: ${s.attempts}. Tokens in/out: ${s.current.input_tokens}/${s.current.output_tokens}. Model: ${s.current.model_id ?? 'n/a'}.`));
  return h('div', {}, kids);
}

// ---- Member 2: readable summaries for Steps 2-5 (the JSON stays available under "Details") ----
const usd = (n) => (typeof n === 'number' ? `$${Math.round(n).toLocaleString('en-US')}` : 'n/a');
const nv = (x) => (x && typeof x === 'object' ? x.value : x);
const refTag = (x) => (x && x.ref ? h('span', { class: 'muted' }, ` [${x.ref}]`) : null);
// ---- Member 3: readable summaries for Steps 6-8 (the JSON stays available under "Details") ----
const M3_VIEW = {
  6: (o) => [
    h('p', {}, h('strong', {}, `${o.stages.length} interview stage(s)`), ': ', o.stages.map((x) => `${x.name} (${nv(x.duration_min)} min)`).join(' → ')),
    h('p', {}, `${o.questions.length} structured question(s) covering ${new Set(o.questions.map((q) => q.skill)).size} skill(s); 1–5 scoring rubric for ${o.rubric.length} skill(s).`),
    o.removed.length ? h('p', { class: 'muted' }, `${o.removed.length} question(s) were removed for fairness or compliance reasons.`) : null],
  7: (o) => {
    const c6 = state.calcs?.C6, c7 = state.calcs?.C7, c8 = state.calcs?.C8;
    return [
      h('p', {}, h('strong', {}, `${o.phases.length} phase(s)`), ': ', o.phases.map((p) => `${p.name} ${nv(p.weeks)} wk`).join(' → ')),
      c6 ? h('p', {}, 'Projected start date: ', h('strong', {}, c6.projected_start), '. ', typeof c7 === 'number' ? ['Projected cost per hire: ', h('strong', {}, usd(c7)), '. '] : null,
        typeof c8 === 'number' ? ['Recruiter hours: ', h('strong', {}, String(c8)), '.'] : null) : null,
      o.scenarios.length ? h('p', {}, `Scenario(s): ${o.scenarios.map((x, i) => x.name ?? `Scenario ${i + 1}`).join('; ')}.`) : null,
      h('p', { class: 'muted' }, 'Dates, hours and cost are calculated by the server (C6–C8); open the run log for the formulas.')];
  },
  8: (o) => [
    h('p', {}, h('strong', {}, o.verdict === 'approve' ? 'Critic approved the plan' : `Critic sent Step ${o.step} back for correction`), o.issue ? ` — ${o.issue}` : '.'),
    h('ul', {}, (o.checks ?? []).map((c) => h('li', {}, `${c.result.toUpperCase()}: ${c.name} — ${c.note}`)))],
};

const M2_VIEW = {
  2: (o) => o.soc_code === null ? [h('p', {}, o.notes)] : [
    h('p', {}, h('strong', {}, `Occupation ${o.soc_code}`), ` in ${o.area.name} (${o.area.level} figures).`),
    h('p', {}, 'BLS annual pay: 25th ', usd(nv(o.bls.p25)), ' / median ', h('strong', {}, usd(nv(o.bls.p50))), refTag(o.bls.p50), ' / 75th ', usd(nv(o.bls.p75)), h('span', { class: 'muted' }, ` (${o.bls.table_date})`)),
    o.job_ads.length ? h('details', {}, h('summary', {}, `${o.job_ads.length} qualifying job ad(s)`), h('ul', {}, o.job_ads.map((a) => h('li', {}, `${a.title} - ${a.location} - ${usd(nv(a.min))} to ${usd(nv(a.max))} `, refTag(a.min))))) : h('p', { class: 'notice warn' }, 'No qualifying job ads.'),
    h('p', { class: 'muted' }, o.notes)],
  3: (o, cur) => [
    h('p', {}, h('strong', {}, o.title), ` - ${o.location} (${o.work_mode}) - ${usd(nv(o.pay_range.min))} to ${usd(nv(o.pay_range.max))}`, h('span', { class: 'muted' }, ` (posting revision ${cur.revision})`)),
    h('p', {}, o.summary),
    h('ul', {}, o.responsibilities.map((r) => h('li', {}, r))),
    h('p', {}, h('strong', {}, 'Required: '), o.required.join(', '), o.preferred.length ? h('span', {}, h('strong', {}, ' Preferred: '), o.preferred.join(', ')) : null),
    h('p', { class: 'muted' }, o.eeo_statement),
    ...o.questions_for_humans.map((q) => h('p', { class: 'notice warn' }, `Question for a human: ${q}`))],
  4: (o, cur) => [
    h('p', {}, h('strong', {}, o.verdict === 'approve' ? 'Approved' : 'Revise'), ` (review of posting revision ${cur.revision}).`),
    o.fixes.length ? h('ul', {}, o.fixes.map((f) => h('li', {}, `"${f.text_span}": ${f.issue} Suggestion: ${f.suggestion} `, h('span', { class: 'muted' }, `[${f.source_ref}]`)))) : null,
    h('p', {}, h('strong', {}, `Pay rule (${o.pay_rule.location}): `), o.pay_rule.applies === null ? 'not clearly answered by an official source' : o.pay_rule.applies ? 'applies' : 'does not apply', ` - ${o.pay_rule.requirement}`),
    ...o.escalations.map((e) => escalationNote(e))],
  5: (o) => [
    h('ul', {}, o.channels.map((c) => h('li', {}, h('strong', {}, c.name), ` (${c.type}) - ${c.rationale} `, h('span', { class: 'muted' }, `[${c.fee_ref}]`)))),
    h('p', {}, `Expected applicants: ${nv(o.expected_applicants.low)} to ${nv(o.expected_applicants.high)}. `, h('span', { class: 'muted' }, o.expected_applicants.basis)),
    h('p', {}, o.pay_effect_note)],
};

// ---------------------------------------------------------------- Run Owner recovery (K1 restart, K4 continuation)
function recoveryPanel(run, steps) {
  if (run.status !== 'killed' || state.user?.role !== 'run_owner') return null;
  const kill = (run.kill_reason ?? '').slice(0, 2);
  const msg = h('div', { 'aria-live': 'polite' });
  const reason = h('input', { id: 'rec-reason', type: 'text', placeholder: 'Required reason (logged)' });
  const go = async (path, body) => { const x = await api('POST', `/api/runs/${run.run_id}/${path}`, body); if (!x.ok) put(msg, notice('bad', errText(x))); else viewRun(run.run_id); };
  if (kill === 'K2') return h('section', { class: 'card' }, h('h2', {}, 'Recovery'), h('p', {}, 'A K2 stop is terminal. This run cannot be restarted.'));
  if (kill === 'K1') {
    const from = h('select', { id: 'rec-step' }, steps.filter((s) => s.step <= run.current_step).map((s) => h('option', { value: s.step, selected: s.step === run.current_step }, `Step ${s.step}: ${s.name}`)));
    return h('section', { class: 'card' }, h('h2', {}, 'Run Owner recovery: restart'),
      h('p', { class: 'muted' }, 'After the underlying defect is fixed you may restart from the stopped step or an earlier one. Earlier accepted results are reused; later results are superseded and the history stays.'),
      h('div', { class: 'field' }, h('label', { for: 'rec-step' }, 'Restart from'), from), h('div', { class: 'field' }, h('label', { for: 'rec-reason' }, 'Reason'), reason),
      h('button', { onclick: () => go('restart', { from_step: Number(from.value), reason: reason.value }) }, 'Restart run'), msg);
  }
  if (kill === 'K4') {
    const cap = h('input', { id: 'rec-cap', type: 'number', min: String(run.token_cap + 1), max: String(run.token_cap_max), step: '1', value: String(Math.min(run.token_cap_max, run.token_cap + 100000)) });
    return h('section', { class: 'card' }, h('h2', {}, 'Run Owner recovery: continue with a higher cap'),
      h('p', { class: 'muted' }, `This run used ${run.token_total.toLocaleString('en-US')} tokens against a cap of ${run.token_cap.toLocaleString('en-US')}. You may raise the cap for this run only, up to ${run.token_cap_max.toLocaleString('en-US')}. The change is logged and does not change the policy cap.`),
      h('div', { class: 'field' }, h('label', { for: 'rec-cap' }, 'New per-run token cap'), cap), h('div', { class: 'field' }, h('label', { for: 'rec-reason' }, 'Reason'), reason),
      h('button', { onclick: () => go('continue', { token_cap: Number(cap.value), reason: reason.value }) }, 'Continue run'), msg);
  }
  return null;
}

// ---------------------------------------------------------------- Final Package page (Section 13, 14A.7)
const cellNode = (cell, figures) => {
  if (cell == null) return '';
  if (typeof cell === 'string') return cell;
  if (cell.figure) { const f = figures[cell.figure]; return h('span', { class: 'fig' }, f?.display ?? '', h('span', { class: 'ref-tag' }, ` [${f?.ref}]`)); }
  return cell.text ?? '';
};
function blockNode(b, figures) {
  const c = (x) => cellNode(x, figures);
  if (b.type === 'paragraph') return h('p', {}, b.text);
  if (b.type === 'subheading') return h('h3', {}, b.text);
  if (b.type === 'list') return h('ul', {}, b.items.map((i) => h('li', {}, c(i))));
  if (b.type === 'notice') return h('div', { class: 'notice warn' }, b.text);
  if (b.type === 'facts') return h('dl', { class: 'summary' }, b.rows.flatMap((r) => [h('dt', {}, r.label), h('dd', {}, c(r.value))]));
  if (b.type === 'table') return h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, b.columns.map((x) => h('th', { scope: 'col' }, x)))), h('tbody', {}, b.rows.map((row) => h('tr', {}, row.map((x) => h('td', {}, c(x))))))));
  return null;
}
async function viewPackage(id) {
  const r = await api('GET', `/api/runs/${id}/package`);
  if (!r.ok) return show('Final package', h('p', {}, h('a', { href: `#/runs/${id}` }, 'Back to tracker')), notice('info', errText(r)));
  const { package: pkg, integrity } = r.body; const plan = pkg.final_plan; const figs = plan.figures; const rs = pkg.run_summary;
  const root = h('article', { class: 'package' });
  const status = h('span', { class: 'sr-note', 'aria-live': 'polite' });
  const toggle = h('button', { class: 'secondary', 'aria-pressed': 'false', onclick: (e) => { const on = root.classList.toggle('show-refs'); e.target.setAttribute('aria-pressed', String(on)); } }, 'Show sources and calculations');
  const bar = h('div', { class: 'row toolbar' }, h('a', { class: 'btn secondary', href: `#/runs/${id}` }, 'Back to tracker'),
    h('button', { onclick: () => window.print() }, 'Print'),
    h('a', { class: 'btn', href: `/api/runs/${id}/package.pdf`, target: '_blank', rel: 'noopener' }, 'Download PDF'),
    h('button', { class: 'secondary', onclick: async () => { try { await navigator.clipboard.writeText(plan.copy_text); status.textContent = 'Posting copied.'; } catch { status.textContent = 'Copy is not available in this browser.'; } } }, 'Copy posting'),
    toggle, status);
  const approval = h('section', { class: 'card approval' }, h('h2', {}, `${plan.approval.status}`),
    h('p', {}, `Final sign-off by ${plan.approval.role.replaceAll('_', ' ')} (${plan.approval.by}) on ${plan.approval.at}.`), h('p', { class: 'muted' }, `Reason: ${plan.approval.reason}`),
    integrity?.verified ? h('p', {}, 'Integrity check passed: every figure equals its stored value.') : notice('bad', `Integrity check failed: ${(integrity?.errors ?? ['unknown']).join('; ')}`));
  const cards = h('div', { class: 'grid cards' }, plan.cards.map((c) => h('div', { class: 'card stat' }, h('div', { class: 'muted' }, c.label), h('div', { class: 'stat-value' }, c.cells.flatMap((x, i) => [i ? c.sep : '', cellNode(x, figs)])))));
  const summary = h('section', { class: 'card' }, h('h2', {}, 'One-page summary'), h('p', {}, pkg.one_page_summary.text));
  const sections = plan.sections.map((s) => h('section', { class: 'card' }, h('h2', {}, `${s.number}. ${s.title}`), s.blocks.map((b) => blockNode(b, figs))));
  const run = h('section', { class: 'card' }, h('h2', {}, 'Run summary'), h('dl', { class: 'summary' },
    h('dt', {}, 'Tokens through Step 9'), h('dd', {}, `${rs.usage_through_step_9.token_total.toLocaleString('en-US')} (cap ${rs.usage_through_step_9.token_cap.toLocaleString('en-US')})`),
    h('dt', {}, 'Cost'), h('dd', {}, `$${rs.usage_through_step_9.cost_usd.toFixed(4)}`), h('dt', {}, 'Audit log entries'), h('dd', {}, String(rs.log_entries)),
    h('dt', {}, 'Human governance'), h('dd', {}, `${rs.human_governance.decisions} decision(s), ${rs.human_governance.governed_changes} governed change(s), ${rs.human_governance.text_edits} text edit(s)`),
    h('dt', {}, 'Versions'), h('dd', {}, `App ${rs.versions.app}; Core Contract ${rs.versions.contract}`)),
    h('p', { class: 'muted' }, `${rs.usage_through_step_9.note} `, h('a', { href: `#/runs/${id}/log` }, 'Open run log and cost')));
  const appendix = h('section', { class: 'card appendix' }, h('h2', {}, 'Appendix: sources and calculations'),
    plan.appendix.sources.length ? table(['ID', 'URL', 'Date', 'Evidence'], plan.appendix.sources.map((s) => [s.source_id, s.url, s.page_date ?? '', s.figure_or_quote])) : h('p', { class: 'muted' }, 'No web sources were registered.'),
    table(['Calc', 'Formula', 'Inputs', 'Result'], plan.appendix.calculations.map((c) => [c.calc_id, c.formula, c.inputs_refs.join(', '), typeof c.result === 'object' ? `projected start ${c.result.projected_start}` : String(c.result)])),
    h('p', { class: 'muted' }, `Knowledge-base versions: ${plan.appendix.kb_versions.join(', ')}.`));
  put(root, approval, cards, summary, sections, run, appendix, h('p', { class: 'muted advisory-foot' }, plan.advisory));
  show(plan.title, bar, root);
}

// ---------------------------------------------------------------- log + cost, past runs, KB
const table = (cols, rows, cls) => h('table', cls ? { class: cls } : {},h('thead', {}, h('tr', {}, cols.map((c) => h('th', { scope: 'col' }, c)))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c) => h('td', {}, c ?? ''))))));
async function viewLog(id) {
  const r = await api('GET', `/api/runs/${id}/log`);
  if (!r.ok) return show('Run not found', notice('bad', errText(r)));
  const d = r.body;
  show(`Run log and cost: ${id}`, h('p', {}, h('a', { href: `#/runs/${id}` }, 'Back to tracker')),
    h('section', { class: 'card' }, h('h2', {}, 'Tokens and cost'), h('p', {}, `Total tokens ${d.usage.token_total}; cost $${d.usage.cost_usd.toFixed(4)}; totals ${d.usage.sum_matches_total ? 'match' : 'DO NOT match'} the sum of stored attempts.`),
      table(['Step', 'Attempt', 'Status', 'Input', 'Output', 'Model'], d.usage.per_attempt.map((a) => [a.step, a.attempt, a.status, a.input_tokens, a.output_tokens, a.model_id ?? '']))),
    h('section', { class: 'card' }, h('h2', {}, 'Log entries'), table(['Time (UTC)', 'Step', 'Agent', 'Prompt version', 'Asked by', 'Summary', 'Flags raised', 'Next action'], d.log_entries.map((l) => [l.timestamp, l.step, l.agent, l.instruction_version, l.asked_by, l.answer_summary, (l.flags_raised ?? []).join(', '), l.next_action]))),
    h('section', { class: 'card' }, h('h2', {}, 'Flags'), d.flags.length ? table(['ID', 'Code', 'Step', 'Status', 'Cleared by', 'Reason'], d.flags.map((f) => [f.flag_id, f.code, f.raised_by_step, f.status, f.cleared_by, f.reason])) : h('p', { class: 'muted' }, 'None.')),
    h('section', { class: 'card' }, h('h2', {}, 'Sources'), d.sources.length ? table(['ID', 'URL', 'Date', 'Used by'], d.sources.map((s) => [s.source_id, s.url, s.page_date, s.used_by_step])) : h('p', { class: 'muted' }, 'None yet (sources are registered by Steps 2, 4, 5, 6 and 7).')),
    h('section', { class: 'card' }, h('h2', {}, 'Calculations'), d.calculations.length ? table(['ID', 'Formula', 'Inputs', 'Result'], d.calculations.map((c) => [c.calc_id, c.formula, JSON.stringify(c.inputs_refs), JSON.stringify(c.result)])) : h('p', { class: 'muted' }, 'None yet (C1-C8 are produced by Steps 2, 5 and 7).')),
    h('section', { class: 'card' }, h('h2', {}, 'Decisions and human edits'), h('p', { class: 'muted' }, `Decisions: ${d.decisions.length}. Human edits: ${d.human_edits.length}.`)));
}
async function viewRuns() {
  const r = await api('GET', '/api/runs?scope=past');
  show('Past Runs', h('p', { class: 'muted' }, 'Runs that are finished or ended. Runs still waiting on a decision are on the home page.'), h('section', { class: 'card' }, r.body.runs.length ? table(['Run', 'Role', 'Location', 'Status', 'Open flags', 'Tokens', 'Cost', 'Submitted'],
    r.body.runs.map((x) => [h('a', { href: `#/runs/${x.run_id}` }, x.run_id), x.title, x.location ? `${x.location.city}, ${x.location.state}` : '', badge(x.status), x.open_flags.join(', '), x.token_total, `$${x.cost_usd.toFixed(4)}`, x.created_at])) : h('p', { class: 'muted' }, 'No runs you can see yet.')));
}
async function viewKb(id) {
  if (id) {
    const r = await api('GET', `/api/kb/${id}`);
    if (!r.ok) return show('Not found', notice('bad', errText(r)));
    return show(`${r.body.id} (read-only)`, h('p', {}, h('a', { href: '#/kb' }, 'All artifacts')),
      h('section', { class: 'card' }, h('dl', { class: 'summary' }, ['version', 'name', 'custodian', 'authority', 'purpose', 'effective_date', 'change_note'].flatMap((k) => [h('dt', {}, humanize(k)), h('dd', {}, String(r.body[k] ?? ''))]))),
      h('pre', {}, JSON.stringify(r.body.content, null, 2)));
  }
  const r = await api('GET', '/api/kb');
  show('Knowledge Base', notice('info', 'Artifacts are versioned and read-only at runtime. There are no edit controls; a change is a new version.'),
    h('section', { class: 'card' }, table(['Artifact', 'Version', 'Effective', 'Purpose'], r.body.artifacts.map((a) => [h('a', { href: `#/kb/${a.id}` }, a.id), a.version, a.effective_date, a.purpose]), 'kb-list')));
}

// ---------------------------------------------------------------- router
async function render() {
  const route = location.hash.replace(/^#\/?/, '');
  if (!state.user) { const st = await api('GET', '/api/auth/status'); state.auth = st.body; state.user = st.body?.user ?? null; }
  if (state.user) { const hz = await api('GET', '/api/health'); state.provider = hz.body?.provider; }
  renderShell(route);
  if (!state.user) { if (route !== 'signin') location.hash = '#/signin'; return viewSignIn(); }
  const parts = route.split('/');
  try {
    if (route === '' ) return await viewHome();
    if (route === 'signin') { location.hash = '#/'; return; }
    if (route === 'new') return await viewNew();
    if (route === 'runs') return await viewRuns();
    if (parts[0] === 'runs' && parts[2] === 'log') return await viewLog(parts[1]);
    if (parts[0] === 'runs' && parts[2] === 'package') return await viewPackage(parts[1]);
    if (parts[0] === 'runs' && parts[2] === 'edit') return await viewNew(parts[1]);
    if (parts[0] === 'runs' && parts[1]) return await viewRun(parts[1]);
    if (parts[0] === 'kb') return await viewKb(parts[1]);
    show('Not found', h('p', {}, 'That page does not exist.'));
  } catch (e) {
    show('Something went wrong', notice('bad', 'The page could not be displayed. Please reload.'));
    console.error(e);
  }
}
window.addEventListener('hashchange', render);
render();
