// Step 10 - Package Assembler (Member 1, final block). Section 7 / 21.4: "No web. Final plan rendered from stored approved
// data; summary numbers must equal stored values." Inputs are ONLY accepted, persisted outputs, the decisions, the audit
// log and the usage ledger (ctx.packageData()). Code renders the plan from a verified figure table; the one model call
// writes the one-page summary prose with {{placeholders}} and may not contain any number itself (Decision: placeholder
// template). Code fills the placeholders from stored figures and then re-checks that no stray number remains.
import { checkOutputKeys, ESCALATIONS } from '../../../contracts/index.mjs';
import { SchemaError } from '../../orchestrator/errors.mjs';
import { buildFigures, verifyFigures } from './figures.mjs';
import { assemblePlan, assembleRunSummary } from './assemble.mjs';
import { formatDate } from './format.mjs';

export const STEP10_INSTRUCTION_KB = 'KB-AGT-10-v1';
const PLACEHOLDER = /\{\{\s*([a-z0-9_]+)\s*\}\}/g;
/** A summary that omits these is not a summary of the plan. */
export const REQUIRED_PLACEHOLDERS = ['budget_min', 'budget_max', 'bls_p50', 'c4_gap', 'projected_start', 'c7_cost_per_hire'];

/** Deterministic preconditions (Sections 6.1, 6.3): Step 10 runs only after required decisions and final sign-off. */
export function step10Precheck({ accepted, flags, decisions }) {
  if (decisions.some((d) => d.decision === 'reject')) return { code: 'PLAN_REJECTED', message: 'A rejected plan cannot be assembled into a final package.' };
  const s9 = accepted(9);
  const signed = (s9?.output?.decisions ?? []).some((d) => d.escalation_id === 'FINAL_SIGNOFF' && d.role === 'run_owner');
  if (!signed) return { code: 'NOT_SIGNED_OFF', message: 'The Run Owner must record the final sign-off before the package can be assembled.' };
  if (flags.some((f) => f.status === 'open' && ESCALATIONS[f.code])) return { code: 'OPEN_ESCALATIONS', message: 'Every governed escalation must be decided before the package can be assembled.' };
  if (accepted(8)?.output?.verdict !== 'approve') return { code: 'CRITIC_NOT_APPROVED', message: 'The critic must approve the plan before the package can be assembled.' };
  for (let s = 1; s <= 7; s++) if (!accepted(s)) return { code: 'UPSTREAM_MISSING', message: `Accepted output for Step ${s} is required.` };
  return null;
}

export function textFactsFor(data) {
  const c6 = data.calcs.C6;
  const resolved = [...new Set(data.flags.filter((f) => /^E[1-8]$/.test(f.code) && f.status === 'cleared').map((f) => f.code))];
  return {
    projected_start: formatDate(c6.projected_start),
    requested_start: formatDate(data.request.requested_start_date),
    timeline_status: c6.projected_start > data.request.requested_start_date ? 'later than requested' : 'on or before the requested date',
    escalations_resolved: resolved.length ? resolved.join(', ') : 'none',
  };
}

const literalsFor = (r) => [r.title, r.level, r.department, r.location?.city, r.location?.state].filter((x) => typeof x === 'string' && x.length);

/** Validate and fill the model's summary template. Pure; returns { errors, text, used }. */
export function renderSummary(template, { figures, textFacts, literals }) {
  const errors = [];
  if (typeof template !== 'string' || !template.trim()) return { errors: ['summary_template must be non-empty text'] };
  if (template.length > 1800) errors.push('summary_template is too long for one page');
  const used = [];
  let stripped = template.replace(PLACEHOLDER, (_m, key) => { used.push(key); return ' '; });
  for (const k of new Set(used)) if (!(k in figures) && !(k in textFacts)) errors.push(`unknown placeholder {{${k}}}`);
  for (const k of REQUIRED_PLACEHOLDERS) if (!used.includes(k)) errors.push(`summary_template must use {{${k}}}`);
  if (/\{\{|\}\}/.test(stripped)) errors.push('malformed placeholder');
  for (const lit of [...literals].sort((a, b) => b.length - a.length)) stripped = stripped.split(lit).join(' ');
  if (/[\d$%]/.test(stripped)) errors.push('summary text contains a number, $ or % that is not a placeholder; every number must come from a stored figure');
  if (errors.length) return { errors };
  const text = template.replace(PLACEHOLDER, (_m, key) => figures[key]?.display ?? textFacts[key]);
  // Second, independent check on the RENDERED text: after removing every stored display string no digit may remain.
  let rest = text;
  const known = [...Object.values(figures).map((f) => f.display), ...Object.values(textFacts), ...literals].sort((a, b) => b.length - a.length);
  for (const k of known) rest = rest.split(k).join(' ');
  if (/\d/.test(rest)) errors.push('rendered summary contains a number that is not a stored figure');
  return { errors, text, used: [...new Set(used)] };
}

export function validateStep10Output(o) {
  const e = checkOutputKeys(10, o);
  if (e.length) return e;
  if (!Array.isArray(o.final_plan?.sections) || o.final_plan.sections.length !== 6) e.push('final_plan must contain exactly six numbered sections');
  else if (!o.final_plan.sections.every((s) => Array.isArray(s.blocks) && s.blocks.length)) e.push('every section must contain blocks');
  if (!o.final_plan?.figures || typeof o.final_plan.figures !== 'object') e.push('final_plan.figures is required');
  if (typeof o.one_page_summary?.text !== 'string' || !o.one_page_summary.text.trim()) e.push('one_page_summary.text is required');
  if (!o.run_summary || typeof o.run_summary !== 'object') e.push('run_summary is required');
  return e;
}

/** Re-verify a stored package against the stored data. Returns discrepancies (empty = verified, no numeric drift). */
export function verifyPackageOutput(output, data) {
  const errors = [...validateStep10Output(output)];
  if (errors.length) return errors;
  errors.push(...verifyFigures(output.final_plan.figures, data));
  const check = renderSummary(output.one_page_summary.template, { figures: output.final_plan.figures, textFacts: textFactsFor(data), literals: literalsFor(data.request) });
  if (check.errors.length) errors.push(...check.errors.map((x) => `summary: ${x}`));
  else if (check.text !== output.one_page_summary.text) errors.push('summary: stored text differs from the template rendered with stored figures');
  return errors;
}

export function createStep10() {
  return {
    step: 10,
    agent: 'Package assembler',
    instructionKb: STEP10_INSTRUCTION_KB,
    kbRefs: ['KB-SYN-v1'],
    validateOutput: validateStep10Output,
    precheck: step10Precheck,

    async run(ctx) {
      const data = ctx.packageData();
      let figures;
      try { figures = buildFigures(data); } catch (e) { throw new SchemaError([e.message]); }
      const textFacts = textFactsFor(data);
      const literals = literalsFor(data.request);

      const response = await ctx.callModel({
        inputs: {
          role: { title: data.request.title, level: data.request.level, department: data.request.department, city: data.request.location.city, state: data.request.location.state },
          figures_available: Object.values(figures).map((f) => ({ key: f.key, label: f.label, display: f.display })),
          text_facts: textFacts,
          required_placeholders: REQUIRED_PLACEHOLDERS,
          rules: 'Write one short paragraph. Use {{key}} placeholders for every number or date. Never type a digit, $ or % yourself.',
        },
      });
      const rendered = renderSummary(response.output?.summary_template, { figures, textFacts, literals });
      if (rendered.errors.length) throw new SchemaError(rendered.errors);

      const assembled_at = ctx.now.toISOString();
      const final_plan = assemblePlan(data, figures);
      const run_summary = assembleRunSummary(data, { assembled_at, integrity: { figures_checked: Object.keys(figures).length, discrepancies: 0, summary_numbers_checked: true } });
      const output = { final_plan, one_page_summary: { text: rendered.text, template: response.output.summary_template, placeholders: rendered.used }, run_summary };

      const drift = verifyPackageOutput(output, data);
      if (drift.length) throw new SchemaError(drift);
      return {
        output, stepStatus: 'completed',
        summary: `Final package assembled from stored approved outputs: ${Object.keys(figures).length} traced figures verified, summary numbers equal stored values.`,
        retrieved: { source: 'accepted stored outputs, decisions, usage ledger', figures_verified: Object.keys(figures).length, summary_placeholders: rendered.used },
      };
    },
  };
}

/** Mock responder for Step 10: deterministic summary prose using only placeholders. */
export function step10MockResponder() {
  return (envelope) => {
    const { role, figures_available: avail, text_facts: facts } = envelope.inputs;
    const has = (k) => avail.some((f) => f.key === k);
    const parts = [
      `${role.title} (${role.level}) in ${role.city}, ${role.state}.`,
      'Requested pay is {{budget_min}} to {{budget_max}} against a BLS median of {{bls_p50}}, a budget gap of {{c4_gap}}.',
      has('c5_channel_cost') ? 'Planned channel cost is {{c5_channel_cost}}.' : null,
      'Projected cost per hire is {{c7_cost_per_hire}}' + (has('c8_recruiter_hours') ? ' with {{c8_recruiter_hours}} of recruiter time.' : '.'),
      'The projected start is {{projected_start}}, which is {{timeline_status}}.',
      facts.escalations_resolved && facts.escalations_resolved !== 'none' ? 'Escalations decided by humans: {{escalations_resolved}}.' : 'No escalations needed a human decision beyond sign-off.',
    ].filter(Boolean);
    return { output: { summary_template: parts.join(' ') } };
  };
}
