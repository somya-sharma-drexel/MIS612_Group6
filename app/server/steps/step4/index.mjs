// Step 4 - Bias & Compliance Reviewer (Member 2). Section 6.3, 7, 10, 21.4, 21.7.
// Code runs the KB-LANG-v1 starter scan first; the agent may add fixes but every fix needs a source_ref
// (KB-LANG-v1 or a PASSING official source); the pay rule must cite a passing official source or E5 is raised.
// Verdict is decided in code: any accepted fix => 'revise' (back to Step 3, next posting revision);
// a failed review at posting revision >= 3 => E6 instead of looping again (stepStatus 'escalated').
import { checkOutputKeys, isPlainObject, STEP4_VERDICT } from '../../../contracts/index.mjs';
import { SchemaError } from '../../orchestrator/errors.mjs';
import { evaluateSource, allPassed, sourceRecord, sourceIdAllocator, hostOf } from '../m2common/fitness.mjs';

export const STEP4_INSTRUCTION_KB = 'KB-AGT-04-v1';
export const MAX_REVIEWS = 3;

export function validateStep4Output(o) {
  const errs = checkOutputKeys(4, o);
  if (errs.length) return errs;
  if (!STEP4_VERDICT.includes(o.verdict)) errs.push(`verdict must be one of ${STEP4_VERDICT.join('|')}`);
  if (!Array.isArray(o.fixes) || !o.fixes.every((f) => isPlainObject(f) && ['text_span', 'issue', 'suggestion', 'source_ref'].every((k) => typeof f[k] === 'string' && f[k]))) errs.push('fixes must be [{text_span,issue,suggestion,source_ref}]');
  const p = o.pay_rule;
  if (!isPlainObject(p) || typeof p.location !== 'string' || !(p.applies === null || typeof p.applies === 'boolean') || typeof p.requirement !== 'string') errs.push('pay_rule must be {location,applies(bool|null),requirement,url,retrieved,quote}');
  if (!Array.isArray(o.escalations)) errs.push('escalations must be an array');
  if (o.verdict === 'approve' && o.fixes.length) errs.push('approve verdict cannot carry open fixes');
  return errs;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Deterministic KB-LANG-v1 starter scan over every posting text field. Whole-word, case-insensitive. */
export function starterScan(posting, kbLang) {
  const fields = [['title', [posting.title]], ['summary', [posting.summary]], ['responsibilities', posting.responsibilities ?? []], ['required', posting.required ?? []], ['preferred', posting.preferred ?? []]];
  const hits = [];
  for (const cat of kbLang.content.categories) for (const t of cat.terms) {
    const re = new RegExp(`(?<![\\w-])${esc(t.phrase)}(?![\\w-])`, 'i');
    for (const [field, texts] of fields) texts.forEach((text, i) => {
      const m = typeof text === 'string' ? text.match(re) : null;
      if (m) hits.push({ field: Array.isArray(posting[field]) ? `${field}[${i}]` : field, text_span: m[0], issue: `${cat.issue} (${cat.category})`, suggestion: t.suggestion, source_ref: 'KB-LANG-v1' });
    });
  }
  // Longer phrases win over contained shorter ones in the same field ("high-energy" vs "energetic" is separate).
  const keep = hits.filter((h) => !hits.some((o) => o !== h && o.field === h.field && o.text_span.length > h.text_span.length && o.text_span.toLowerCase().includes(h.text_span.toLowerCase())));
  const required = kbLang.content.eeo_required_phrase;
  if (required && !String(posting.eeo_statement ?? '').toLowerCase().includes(required)) {
    keep.push({ field: 'eeo_statement', text_span: String(posting.eeo_statement ?? '').slice(0, 60) || '(missing)', issue: `EEO statement must include "${required}".`, suggestion: `Add "${required}" to the EEO statement.`, source_ref: 'KB-LANG-v1' });
  }
  return keep;
}

export function createStep4() {
  return {
    step: 4,
    agent: 'Bias & compliance reviewer',
    instructionKb: STEP4_INSTRUCTION_KB,
    kbRefs: ['KB-LANG-v1', 'KB-SRC-v1'],
    validateOutput: validateStep4Output,

    async run(ctx) {
      const posting = ctx.upstream(3);
      if (!posting) throw new SchemaError(['Step 3 posting is not available']);
      const vr = ctx.upstream(1).validated_request;
      const kbSrc = ctx.kb.get('KB-SRC-v1');
      const scan = starterScan(posting, ctx.kb.get('KB-LANG-v1'));

      const resp = await ctx.callModel({
        request: vr,
        inputs: { posting, posting_revision: ctx.revision, starter_scan_hits: scan, location: posting.location, compliance_source_policy: kbSrc.content.kinds.compliance },
      });
      const m = resp.output ?? {};
      if (!isPlainObject(m.pay_rule)) throw new SchemaError(['pay_rule must be an object']);

      // Agent-supplied sources: official compliance sources only (SF-1..SF-4). Passing ones get S ids.
      const nextId = sourceIdAllocator(ctx.registeredSources());
      const sources = []; const passingByUrl = new Map(); const dropped = [];
      for (const s of Array.isArray(m.sources) ? m.sources : []) {
        const ev = evaluateSource('compliance', { ...s, retrieved_at: s?.retrieved_at ?? ctx.now.toISOString() }, { kbSrc, now: ctx.now });
        if (!allPassed(ev.passed_tests)) { dropped.push({ url: s?.url ?? null, reasons: ev.reasons }); continue; }
        const id = nextId();
        sources.push(sourceRecord(id, { ...s, retrieved_at: s.retrieved_at ?? ctx.now.toISOString() }, ev, 4));
        passingByUrl.set(s.url, id);
      }

      // Agent fixes need a valid source_ref (KB-LANG-v1 or a passing source); others are dropped and logged.
      const agentFixes = []; const rejectedFixes = [];
      for (const f of Array.isArray(m.fixes) ? m.fixes : []) {
        if (!isPlainObject(f) || !f.text_span || !f.suggestion) { rejectedFixes.push({ fix: f, reason: 'malformed' }); continue; }
        const ref = f.source_ref === 'KB-LANG-v1' ? 'KB-LANG-v1' : passingByUrl.get(f.source_ref) ?? (sources.some((s) => s.source_id === f.source_ref) ? f.source_ref : null);
        if (!ref) { rejectedFixes.push({ fix: f, reason: 'source_ref is not KB-LANG-v1 or a passing official source' }); continue; }
        if (scan.some((h) => h.text_span.toLowerCase() === String(f.text_span).toLowerCase())) continue; // already covered
        agentFixes.push({ text_span: String(f.text_span), issue: String(f.issue ?? 'Compliance issue'), suggestion: String(f.suggestion), source_ref: ref });
      }
      const fixes = [...scan.map(({ text_span, issue, suggestion, source_ref }) => ({ text_span, issue, suggestion, source_ref })), ...agentFixes];

      // Pay rule: authoritative only with a passing official source and a definite answer.
      const pr = m.pay_rule;
      const prSource = typeof pr.url === 'string' ? passingByUrl.get(pr.url) ?? null : null;
      const payRuleAnswered = !!prSource && typeof pr.applies === 'boolean';
      const pay_rule = {
        location: posting.location,
        applies: payRuleAnswered ? pr.applies : null,
        requirement: payRuleAnswered ? String(pr.requirement ?? '') : `${String(pr.requirement ?? '').trim() || 'No official source clearly answered whether a pay-transparency rule applies.'} [Not authoritative: no passing official source; escalated E5.]`,
        url: typeof pr.url === 'string' ? pr.url : null,
        retrieved: typeof pr.retrieved === 'string' ? pr.retrieved : null,
        quote: typeof pr.quote === 'string' ? pr.quote : null,
        ...(prSource ? { source_ref: prSource } : {}),
      };

      const verdict = fixes.length ? 'revise' : 'approve';
      const flags = []; const escalations = [];
      if (!payRuleAnswered) {
        const msg = `Pay-transparency rule for ${posting.location} is not clearly answered by a cited official source. Compliance Reviewer decides at Step 9; blocks final posting.`;
        flags.push({ code: 'E5', message: msg }); escalations.push({ code: 'E5', message: msg });
      }
      let stepStatus = verdict === 'approve' ? 'passed' : 'revise';
      if (verdict === 'revise' && ctx.revision >= MAX_REVIEWS) {
        const msg = `Posting failed Step 4 review ${ctx.revision} times (${fixes.length} open fix(es)); stopping the 3<->4 loop. Compliance Reviewer decides at Step 9; blocks final posting.`;
        flags.push({ code: 'E6', message: msg }); escalations.push({ code: 'E6', message: msg });
        stepStatus = 'escalated';
      } else if (verdict === 'approve' && escalations.length) stepStatus = 'escalated';

      return {
        output: { verdict, fixes, pay_rule, escalations },
        stepStatus, sources, flags_raised: flags,
        summary: `Review of posting revision ${ctx.revision}: ${verdict}${fixes.length ? ` (${fixes.length} fix(es))` : ''}${escalations.length ? `; escalated ${escalations.map((e) => e.code).join(', ')}` : ''}.`,
        retrieved: { posting_revision: ctx.revision, starter_scan_hits: scan.length, agent_fixes_accepted: agentFixes.length, agent_fixes_rejected: rejectedFixes, agent_verdict: m.verdict ?? null, verdict_decided_by: 'code', dropped_sources: dropped, pay_rule_source_host: hostOf(pr.url) },
      };
    },
  };
}
