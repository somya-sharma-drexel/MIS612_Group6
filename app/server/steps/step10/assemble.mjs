// Deterministic assembly of the final package (Step 10). Everything here is code rendering STORED, approved data into a
// document model of blocks. No model text is trusted for any number: numbers are `{ figure: key }` cells resolved from the
// verified figure table (figures.mjs). The same block model is rendered by the browser page and by the PDF export.
import { ESCALATIONS, STEPS } from '../../../contracts/index.mjs';
import { FORMATTERS, formatDate, formatDateTime } from './format.mjs';

const F = (key) => ({ figure: key });
const T = (text) => ({ text });
const human = (s) => String(s ?? '').replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());
const SECTION_TITLES = ['Market pay benchmark', 'Job posting', 'Sourcing strategy', 'Interview plan', 'Timeline and cost', 'Human decisions and sign-off'];

export const cellText = (cell, figures) => (cell == null ? '' : typeof cell === 'string' ? cell : cell.figure ? (figures[cell.figure]?.display ?? '') : (cell.text ?? ''));

export function draftNotices(data) {
  const out = [];
  for (const id of data.run.prompt_versions?.kb ?? []) {
    const status = data.kbInfo?.[id];
    if (status && /DRAFT|PROPOSED/i.test(status)) out.push({ id, status });
  }
  return out;
}

function escalationState(code, data) {
  const flags = data.flags.filter((f) => f.code === code);
  if (!flags.length) return null;
  const f = flags.at(-1);
  const decisions = data.decisions.filter((d) => d.flag_id === f.flag_id);
  const latest = new Map(); for (const d of decisions) latest.set(d.role, d);
  const who = [...latest.values()].map((d) => `${d.decision} by ${human(d.role)}`).join('; ');
  return { code, trigger: ESCALATIONS[code]?.trigger ?? '', status: f.status, detail: who };
}

export function assemblePlan(data, figures) {
  const { request: r, steps, calcs } = data;
  const s2 = steps[2], s3 = steps[3], s4 = steps[4], s5 = steps[5], s6 = steps[6], s7 = steps[7];
  const has = (k) => k in figures;
  const loc = `${r.location.city}, ${r.location.state}`;
  const socTitle = data.socTitle ? `${s2.soc_code} ${data.socTitle}` : s2.soc_code;
  const escRows = (codes) => codes.map((c) => escalationState(c, data)).filter(Boolean)
    .map((e) => `${e.code} (${e.trigger}): ${e.status === 'cleared' ? 'decided' : 'open'}${e.detail ? ` - ${e.detail}` : ''}`);

  // 1. Market pay benchmark
  const pay = [
    { type: 'facts', rows: [
      { label: 'Occupation (BLS)', value: T(socTitle) },
      { label: 'Area', value: T(`${s2.area.name} (${s2.area.level} figures)`) },
      { label: 'BLS reference', value: T(`${s2.bls.table_date}, ${s2.bls.url}`) },
      { label: 'BLS 25th percentile', value: F('bls_p25') }, { label: 'BLS median', value: F('bls_p50') }, { label: 'BLS 75th percentile', value: F('bls_p75') },
      { label: 'Requested budget minimum', value: F('budget_min') }, { label: 'Requested budget maximum', value: F('budget_max') },
      { label: 'Budget midpoint vs BLS median', value: F('c4_gap') },
      ...(has('c1_ad_median') ? [{ label: 'Median of qualifying job-ad midpoints', value: F('c1_ad_median') }] : []),
      ...(has('c2_disagreement') ? [{ label: 'Difference between BLS median and job ads', value: F('c2_disagreement') }] : []),
      ...(has('c3_snapshot_diff') ? [{ label: 'Live BLS vs saved snapshot difference', value: F('c3_snapshot_diff') }] : []),
    ] },
    ...(s2.job_ads.length ? [{ type: 'subheading', text: 'Qualifying job ads' }, { type: 'table', columns: ['Posting', 'Location', 'Posted', 'Minimum', 'Maximum'],
      rows: s2.job_ads.map((a, i) => [T(a.title), T(a.location), T(formatDate(a.posted_date)), F(`ad_${i + 1}_min`), F(`ad_${i + 1}_max`)]) }] : [{ type: 'notice', tone: 'warn', text: 'No qualifying job ads were available for the cross-check.' }]),
    ...(escRows(['E1', 'E2', 'E3', 'E4']).length ? [{ type: 'subheading', text: 'Pay escalations' }, { type: 'list', items: escRows(['E1', 'E2', 'E3', 'E4']) }] : []),
  ];

  // 2. Job posting
  const posting = [
    { type: 'facts', rows: [
      { label: 'Title', value: T(s3.title) }, { label: 'Level', value: T(r.level) }, { label: 'Department', value: T(r.department) },
      { label: 'Location', value: T(`${s3.location} (${s3.work_mode})`) },
      { label: 'Posted pay minimum', value: F('pay_min') }, { label: 'Posted pay maximum', value: F('pay_max') },
    ] },
    { type: 'paragraph', text: s3.summary },
    { type: 'subheading', text: 'Responsibilities' }, { type: 'list', items: s3.responsibilities },
    { type: 'subheading', text: 'Required skills' }, { type: 'list', items: s3.required },
    ...(s3.preferred.length ? [{ type: 'subheading', text: 'Preferred skills' }, { type: 'list', items: s3.preferred }] : []),
    { type: 'paragraph', text: s3.eeo_statement },
    { type: 'subheading', text: 'Bias and compliance review' },
    { type: 'facts', rows: [
      { label: 'Verdict', value: T(s4.verdict === 'approve' ? 'Approved' : 'Revision requested') },
      { label: 'Pay transparency rule', value: T(`${s4.pay_rule.location}: ${s4.pay_rule.applies === null ? 'not clearly answered by an official source' : s4.pay_rule.applies ? 'applies' : 'does not apply'}`) },
      { label: 'Requirement noted', value: T(s4.pay_rule.requirement) },
    ] },
    ...(escRows(['E5', 'E6']).length ? [{ type: 'list', items: escRows(['E5', 'E6']) }] : []),
  ];

  // 3. Sourcing
  const sourcing = [
    { type: 'table', columns: ['Channel', 'Type', 'Why'], rows: s5.channels.map((c) => [T(c.name), T(human(c.type)), T(c.rationale)]) },
    { type: 'facts', rows: [
      { label: 'Channel cost total', value: F('c5_channel_cost') },
      { label: 'Expected applicants, low', value: F('applicants_low') }, { label: 'Expected applicants, high', value: F('applicants_high') },
    ] },
    { type: 'paragraph', text: s5.expected_applicants.basis }, { type: 'paragraph', text: s5.pay_effect_note },
  ];

  // 4. Interview plan
  const skills = [...new Set(s6.rubric.map((x) => x.skill))];
  const interview = [
    { type: 'subheading', text: 'Stages' },
    { type: 'table', columns: ['Stage', 'Duration', 'Interviewers'], rows: s6.stages.map((st, i) => [T(st.name), F(`stage_${i + 1}_duration`), T(st.interviewers.join(', '))]) },
    { type: 'subheading', text: 'Questions' },
    { type: 'table', columns: ['Skill', 'Stage', 'Format', 'Question'], rows: s6.questions.map((q) => [T(q.skill), T(q.stage), T(q.format), T(q.text)]) },
    { type: 'subheading', text: 'Scoring rubric (1 to 5)' },
    { type: 'table', columns: ['Skill', '1', '2', '3', '4', '5'], rows: skills.map((sk) => { const a = s6.rubric.find((x) => x.skill === sk).anchors; return [T(sk), T(a[1]), T(a[2]), T(a[3]), T(a[4]), T(a[5])]; }) },
  ];

  // 5. Timeline and cost
  const c6 = calcs.C6;
  const late = c6.projected_start > r.requested_start_date;
  const timeline = [
    { type: 'facts', rows: [
      { label: 'Requested start date', value: T(formatDate(r.requested_start_date)) },
      { label: 'Projected start date', value: T(formatDate(c6.projected_start)) },
      { label: 'Against the request', value: T(late ? 'Projected start is LATER than requested' : 'Projected start meets the requested date') },
      { label: 'Projected cost per hire', value: F('c7_cost_per_hire') }, { label: 'Recruiter hours', value: F('c8_recruiter_hours') },
    ] },
    { type: 'table', columns: ['Phase', 'Length', 'From', 'To'], rows: c6.timeline.map((p, i) => [T(p.name), F(`phase_${i + 1}_weeks`), T(formatDate(p.from)), T(formatDate(p.to))]) },
    ...(s7.scenarios?.length ? [{ type: 'subheading', text: 'Planning scenarios' }, { type: 'list', items: s7.scenarios.map((x) => `${x.name}: ${x.note}`) }] : []),
    ...(escRows(['E7']).length ? [{ type: 'list', items: escRows(['E7']) }] : []),
  ];
  const notices = draftNotices(data);
  if (notices.length) timeline.push({ type: 'notice', tone: 'warn', text: `Planning inputs rely on draft or proposed policy files that still need team approval: ${notices.map((n) => n.id).join(', ')}. Treat cost and timeline figures as classroom estimates.` });

  // 6. Human decisions and sign-off
  const signoff = data.decisions.find((d) => d.escalation_id === 'FINAL_SIGNOFF');
  const rows = data.decisions.filter((d) => d.escalation_id !== 'FINAL_SIGNOFF').map((d) => {
    const nv = d.new_value;
    const change = d.decision !== 'change' || !nv ? '' : nv.budget_min !== undefined
      ? `Budget changed to ${FORMATTERS.money(nv.budget_min)} - ${FORMATTERS.money(nv.budget_max)}` : `Start date changed to ${formatDate(nv)}`;
    return [T(d.escalation_id), T(ESCALATIONS[d.escalation_id]?.trigger ?? ''), T(human(d.decision)), T(human(d.role)), T(formatDateTime(d.timestamp)), T(change ? `${d.reason} (${change})` : d.reason)];
  });
  const decisions = [
    { type: 'facts', rows: [
      { label: 'Final sign-off', value: T(`${human(signoff.role)} (${signoff.decided_by}), ${formatDateTime(signoff.timestamp)}`) },
      { label: 'Sign-off reason', value: T(signoff.reason) },
      { label: 'Open escalations at assembly', value: T('None') },
    ] },
    ...(rows.length ? [{ type: 'table', columns: ['Escalation', 'Trigger', 'Decision', 'Role', 'When', 'Reason'], rows }] : [{ type: 'paragraph', text: 'No escalations required a human decision on this run beyond the final sign-off.' }]),
  ];

  const blocksBySection = [pay, posting, sourcing, interview, timeline, decisions];
  const sections = blocksBySection.map((blocks, i) => ({ id: ['market_pay', 'job_posting', 'sourcing', 'interview_plan', 'timeline_cost', 'decisions_signoff'][i], number: i + 1, title: SECTION_TITLES[i], blocks }));

  const copy = [s3.title, `${s3.location} (${s3.work_mode})`, `Pay range: ${figures.pay_min.display} to ${figures.pay_max.display}`, '', s3.summary, '',
    'Responsibilities', ...s3.responsibilities.map((x) => `- ${x}`), '', 'Required skills', ...s3.required.map((x) => `- ${x}`),
    ...(s3.preferred.length ? ['', 'Preferred skills', ...s3.preferred.map((x) => `- ${x}`)] : []), '', s3.eeo_statement].join('\n');

  return {
    title: `Hiring plan: ${r.title} (${r.level}), ${loc}`,
    approval: { status: 'Approved', by: signoff.decided_by, role: signoff.role, at: signoff.timestamp, reason: signoff.reason },
    cards: [
      { label: 'Requested budget', cells: [F('budget_min'), F('budget_max')], sep: ' to ' },
      { label: 'BLS median pay', cells: [F('bls_p50')], sep: '' },
      { label: 'Budget vs BLS median', cells: [F('c4_gap')], sep: '' },
      { label: 'Projected start', cells: [T(formatDate(c6.projected_start))], sep: '' },
      { label: 'Cost per hire', cells: [F('c7_cost_per_hire')], sep: '' },
    ],
    sections, figures, copy_text: copy, draft_notices: notices,
    appendix: {
      sources: data.sources.map((s) => ({ source_id: s.source_id, url: s.url, domain: s.domain, page_date: s.page_date, figure_or_quote: s.figure_or_quote, used_by_step: s.used_by_step })),
      calculations: data.calcRecords.map((c) => ({ calc_id: c.calc_id, formula: c.formula, inputs_refs: c.inputs_refs, result: c.result })),
      kb_versions: data.run.prompt_versions?.kb ?? [], prompt_versions: data.run.prompt_versions?.prompts ?? {},
    },
    advisory: 'Advisory only: this plan does not publish a job, contact anyone, evaluate or rank people, or take any applicant-tracking action. Humans own pay, compliance and final decisions.',
  };
}

export function assembleRunSummary(data, extra) {
  const byStep = new Map();
  for (const a of data.usage.per_attempt) {
    const e = byStep.get(a.step) ?? { step: a.step, name: STEPS[a.step]?.name ?? '', attempts: 0, input_tokens: 0, output_tokens: 0, models: new Set() };
    e.attempts += 1; e.input_tokens += a.input_tokens; e.output_tokens += a.output_tokens; if (a.model_id) e.models.add(a.model_id);
    byStep.set(a.step, e);
  }
  const governedChanges = data.decisions.filter((d) => d.decision === 'change').length;
  const textEdits = data.humanEdits.filter((e) => e.words_before > 0 || e.words_after > 0);
  return {
    run_id: data.run.run_id, test_case_id: data.run.test_case_id, submitted_by: data.run.created_by, created_at: data.run.created_at, assembled_at: extra.assembled_at,
    usage_through_step_9: { token_total: data.usage.token_total, cost_usd: data.usage.cost_usd, token_cap: data.usage.token_cap, reconciled_with_step_records: data.usage.sum_matches_total,
      note: 'Totals before assembly. Step 10 usage is recorded on its own step result; the run log shows the complete total.' },
    per_step: [...byStep.values()].sort((a, b) => a.step - b.step).map((e) => ({ ...e, models: [...e.models] })),
    escalations: data.flags.filter((f) => /^E[1-8]$/.test(f.code)).map((f) => ({ flag_id: f.flag_id, code: f.code, raised_by_step: f.raised_by_step, status: f.status, cleared_by: f.cleared_by ?? null })),
    sources_registered: data.sources.length, calculations: data.calcRecords.map((c) => c.calc_id), log_entries: data.logEntryCount,
    human_governance: { decisions: data.decisions.filter((d) => d.escalation_id !== 'FINAL_SIGNOFF').length, governed_changes: governedChanges, text_edits: textEdits.length,
      note: 'Governed budget/start-date changes are recorded as zero-word edits and are not counted as text edits (Decision D4 on the 20% writing cap is still open).' },
    versions: { app: data.appVersion, contract: data.contractVersion, kb: data.run.prompt_versions?.kb ?? [], prompts: data.run.prompt_versions?.prompts ?? {} },
    integrity: extra.integrity,
  };
}
