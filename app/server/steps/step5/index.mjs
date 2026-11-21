// Step 5 - Sourcing Strategist (Member 2). Section 7, 21.4, 21.6 (C5).
// The agent picks channels from the KB-COST-v1 catalog and writes rationale + a pay-effect note. Code validates
// every fee_ref, rejects any channel that names/targets an individual (K3 boundary), computes C5 and the expected
// applicant range from KB-COST-v1. The agent never supplies fees or applicant numbers.
import { checkOutputKeys, isPlainObject, isNumericObject } from '../../../contracts/index.mjs';
import { SchemaError } from '../../orchestrator/errors.mjs';
import { screenScope } from '../step1/scope.mjs';
import { fmtPct, fmtUsd } from '../m2common/math.mjs';

export const STEP5_INSTRUCTION_KB = 'KB-AGT-05-v1';

export function validateStep5Output(o) {
  const errs = checkOutputKeys(5, o);
  if (errs.length) return errs;
  if (!Array.isArray(o.channels) || !o.channels.length) errs.push('channels must be a non-empty array');
  else if (!o.channels.every((c) => isPlainObject(c) && ['name', 'type', 'rationale', 'fee_ref'].every((k) => typeof c[k] === 'string') && (c.url === null || typeof c.url === 'string'))) errs.push('channels must be [{name,type,url,rationale,fee_ref}]');
  const e = o.expected_applicants;
  if (!isPlainObject(e) || !isNumericObject(e.low) || !isNumericObject(e.high) || typeof e.basis !== 'string') errs.push('expected_applicants must be {low{value,ref},high{value,ref},basis}');
  else if (e.high.value < e.low.value) errs.push('expected_applicants.high must be >= low');
  if (typeof o.pay_effect_note !== 'string' || !o.pay_effect_note.trim()) errs.push('pay_effect_note must be a non-empty string');
  return errs;
}

/** Map the free-text request level to the KB-COST level buckets. */
export function levelBucket(level) {
  const l = String(level ?? '').toLowerCase();
  if (/\b(entry|junior|intern|graduate|associate)\b/.test(l)) return 'entry';
  if (/\b(senior|lead|principal|staff|manager|director|head)\b/.test(l)) return 'senior';
  return 'mid';
}

export function createStep5() {
  return {
    step: 5,
    agent: 'Sourcing strategist',
    instructionKb: STEP5_INSTRUCTION_KB,
    kbRefs: ['KB-COST-v1'],
    validateOutput: validateStep5Output,

    async run(ctx) {
      const vr = ctx.upstream(1)?.validated_request;
      const posting = ctx.upstream(3);
      if (!vr || !posting) throw new SchemaError(['Step 1 request and Step 3 posting are required']);
      const review = ctx.upstream(4); // passed (approve) or escalated (E5/E6 open)
      const cost = ctx.kb.get('KB-COST-v1').content;
      const bucket = levelBucket(vr.level);
      const catalog = cost.channels.filter((c) => c.fits_levels.includes('all') || c.fits_levels.includes(bucket));
      const C4 = ctx.calculations().find((c) => c.calc_id === 'C4')?.result ?? null;

      const resp = await ctx.callModel({
        request: vr,
        inputs: { posting_summary: posting.summary, title: posting.title, level_bucket: bucket, location: posting.location, c4_budget_gap_pct: C4, catalog: catalog.map(({ fee_ref, name, type }) => ({ fee_ref, name, type })) },
      });
      const m = resp.output ?? {};
      if (!Array.isArray(m.channels)) throw new SchemaError(['channels must be an array']);

      const chosen = []; const rejected = [];
      for (const c of m.channels) {
        const entry = catalog.find((k) => k.fee_ref === c?.fee_ref);
        const scope = screenScope({ rationale: String(c?.rationale ?? ''), name: String(c?.name ?? '') });
        if (scope.violation) { rejected.push({ fee_ref: c?.fee_ref ?? null, reason: 'names or targets an individual (K3 boundary)', rules: scope.reasons.map((r) => r.rule) }); continue; }
        if (!entry) { rejected.push({ fee_ref: c?.fee_ref ?? null, reason: 'fee_ref not in KB-COST-v1 catalog for this level' }); continue; }
        if (chosen.some((x) => x.fee_ref === entry.fee_ref)) continue;
        chosen.push({ ...entry, rationale: String(c.rationale ?? '').trim() || `Fits a ${bucket}-level ${posting.title} search.` });
      }
      if (!chosen.length) throw new SchemaError(['no valid channel selected from the KB-COST-v1 catalog']);

      const C5 = chosen.reduce((s, c) => s + c.fee, 0);
      const low = chosen.reduce((s, c) => s + c.applicants_low, 0);
      const high = chosen.reduce((s, c) => s + c.applicants_high, 0);
      const calculations = [{ calc_id: 'C5', formula: 'sum of KB-COST-v1 fee for the recommended channel mix', inputs_refs: ['KB-COST-v1'], result: C5 }];

      const approved = review?.verdict === 'approve';
      const openPosting = review ? (review.escalations ?? []).map((e) => e.code) : ['NO_REVIEW'];
      const note = (typeof m.pay_effect_note === 'string' && m.pay_effect_note.trim()) ? m.pay_effect_note.trim()
        : C4 === null ? 'Budget position vs market is not available.' : `Budget midpoint is ${fmtPct(C4)} vs the BLS median.`;
      const output = {
        channels: chosen.map(({ name, type, url, rationale, fee_ref }) => ({ name, type, url, rationale, fee_ref })),
        expected_applicants: {
          low: { value: low, ref: 'KB-COST-v1' }, high: { value: high, ref: 'KB-COST-v1' },
          basis: `Sum of KB-COST-v1 per-channel planning assumptions for ${chosen.length} channel(s) (team assumption, unverified benchmark).${approved ? '' : ` Posting not yet approved (${openPosting.join(', ')}): sourcing starts only after the compliance decision.`}`,
        },
        pay_effect_note: note,
      };
      return {
        output, calculations,
        summary: `Sourcing: ${chosen.length} channel(s), C5 ${fmtUsd(C5)}, ${low}-${high} expected applicants${approved ? '' : '; posting approval pending'}${rejected.length ? `; ${rejected.length} channel(s) rejected` : ''}.`,
        retrieved: { level_bucket: bucket, rejected_channels: rejected, c4_used: C4, posting_approved: approved },
      };
    },
  };
}
