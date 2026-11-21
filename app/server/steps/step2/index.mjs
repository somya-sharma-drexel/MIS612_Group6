// Step 2 - Market Pay Analyst (Member 2). Section 7, 10, 14A.4-14A.5, 21.4-21.7.
// Order: deterministic occupation options (no options => TITLE_NOT_MATCHED, zero model spend) -> one model call
// (choose a SOC from the options + report job-ad evidence) -> code inserts BLS figures, runs source fitness,
// computes C1-C4 and raises E1-E4. The agent never supplies BLS figures or arithmetic.
import { checkOutputKeys, isPlainObject, isNumericObject } from '../../../contracts/index.mjs';
import { SchemaError } from '../../orchestrator/errors.mjs';
import { matchOccupations } from './occupation.mjs';
import { evaluateSource, allPassed, sourceRecord, sourceIdAllocator } from '../m2common/fitness.mjs';
import { c1, c2, c3, c4, fmtPct, fmtUsd } from '../m2common/math.mjs';

export const STEP2_INSTRUCTION_KB = 'KB-AGT-02-v1';

export function validateStep2Output(o) {
  const errs = checkOutputKeys(2, o);
  if (errs.length) return errs;
  if (typeof o.notes !== 'string') errs.push('notes must be a string');
  if (!Array.isArray(o.job_ads)) errs.push('job_ads must be an array');
  if (o.soc_code === null) return errs; // TITLE_NOT_MATCHED return path
  if (typeof o.soc_code !== 'string' || !/^\d{2}-\d{4}$/.test(o.soc_code)) errs.push('soc_code must be NN-NNNN');
  if (!isPlainObject(o.area) || typeof o.area.name !== 'string' || !['metro', 'state', 'national'].includes(o.area.level)) errs.push('area must be {code,name,level}');
  if (!isPlainObject(o.bls)) errs.push('bls must be an object');
  else {
    if (!isNumericObject(o.bls.p50)) errs.push('bls.p50 must be {value, ref}');
    for (const k of ['p25', 'p75']) if (o.bls[k] !== null && !isNumericObject(o.bls[k])) errs.push(`bls.${k} must be {value, ref} or null`);
    if (typeof o.bls.url !== 'string' || typeof o.bls.table_date !== 'string') errs.push('bls.url and bls.table_date required');
  }
  for (const [i, a] of (o.job_ads ?? []).entries()) {
    if (!isPlainObject(a) || typeof a.url !== 'string' || typeof a.title !== 'string' || !isNumericObject(a.min) || !isNumericObject(a.max)) errs.push(`job_ads[${i}] must be {url,title,location,posted_date,min{value,ref},max{value,ref}}`);
  }
  return errs;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function createStep2({ labor }) {
  return {
    step: 2,
    agent: 'Market pay analyst',
    instructionKb: STEP2_INSTRUCTION_KB,
    kbRefs: ['KB-COMP-v1', 'KB-SRC-v1', labor.kbId, 'KB-SYN-v1'],
    validateOutput: validateStep2Output,

    async run(ctx) {
      const vr = ctx.upstream(1)?.validated_request;
      if (!vr) throw new SchemaError(['Step 1 validated_request is not available']);
      const kbComp = ctx.kb.get('KB-COMP-v1');
      const kbSrc = ctx.kb.get('KB-SRC-v1');
      const th = kbComp.content.escalation_thresholds;

      const { chain, options } = matchOccupations(vr, ctx.kb.get('KB-SYN-v1'), labor);
      if (!options.length) {
        return {
          output: { soc_code: null, area: null, bls: null, job_ads: [], notes: `TITLE_NOT_MATCHED: no occupation option could be produced for "${vr.title}" in ${vr.location?.city}, ${vr.location?.state}. No model call was made.` },
          stepStatus: 'returned',
          flags_raised: [{ code: 'TITLE_NOT_MATCHED', message: `No occupation option for title "${vr.title}".` }],
          summary: 'Step 2 returned the request: TITLE_NOT_MATCHED (zero Step 2 model spend).',
          retrieved: { occupation_options: [], area_chain: chain, labor_source: labor.kind },
        };
      }

      const resp = await ctx.callModel({
        request: vr,
        inputs: {
          occupation_options: options.map(({ soc, title, match, area, figures }) => ({ soc, title, match, area: area.name, area_level: area.level, p50: figures.p50 })),
          area_chain: chain,
          job_ad_policy: { domains: kbSrc.content.kinds.job_ad.domains, max_age_days: kbComp.content.job_ads.max_age_days },
          ...(ctx.validationErrors ? { previous_validation_errors: ctx.validationErrors } : {}),
        },
      });
      const out = resp.output ?? {};
      const chosen = options.find((o) => o.soc === out.soc_code);
      if (!chosen) throw new SchemaError([`soc_code "${out.soc_code}" must be one of the supplied occupation options: ${options.map((o) => o.soc).join(', ')}`]);
      if (!Array.isArray(out.job_ads)) throw new SchemaError(['job_ads must be an array']);

      const nextId = sourceIdAllocator(ctx.registeredSources());
      const nowIso = ctx.now.toISOString();
      const sources = []; const dropped = []; const qualifying = [];

      for (const ad of out.job_ads) {
        const min = num(ad?.min); const max = num(ad?.max);
        const has_pay_range = min !== null && max !== null && min > 0 && max >= min;
        const cand = {
          url: ad?.url, page_date: ad?.posted_date ?? null, retrieved_at: ad?.retrieved_at ?? nowIso,
          figure_or_quote: has_pay_range ? `${ad.title} | ${ad.location} | ${fmtUsd(min)}-${fmtUsd(max)} annual base` : '',
          location_match: ad?.location_match === true, level_match: ad?.level_match === true,
          open_at_retrieval: ad?.open_at_retrieval === true, has_pay_range,
        };
        const ev = evaluateSource('job_ad', cand, { kbSrc, kbComp, now: ctx.now });
        if (!has_pay_range) ev.reasons.push('no usable annual pay range');
        if (!allPassed(ev.passed_tests) || !has_pay_range) { dropped.push({ url: ad?.url ?? null, reasons: ev.reasons }); continue; }
        const id = nextId();
        sources.push(sourceRecord(id, cand, ev, 2));
        qualifying.push({ id, url: ad.url, title: ad.title, location: ad.location, posted_date: ad.posted_date ?? null, min, max });
      }

      let live = null;
      if (isPlainObject(out.live_bls) && num(out.live_bls.p50) !== null) {
        const cand = { url: out.live_bls.url, page_date: out.live_bls.page_date ?? null, retrieved_at: nowIso, figure_or_quote: `BLS median annual wage ${fmtUsd(out.live_bls.p50)} (${chosen.soc}, ${chosen.area.name})`, location_match: true };
        const ev = evaluateSource('salary', cand, { kbSrc, kbComp, now: ctx.now });
        if (allPassed(ev.passed_tests)) { live = { id: nextId(), p50: out.live_bls.p50 }; sources.push(sourceRecord(live.id, cand, ev, 2)); }
        else dropped.push({ url: out.live_bls.url ?? null, reasons: ev.reasons });
      }

      // ---- calculations (code only) ----
      const p50 = chosen.figures.p50;
      const kbId = labor.kbId;
      const calculations = [];
      const C4 = c4(vr.budget_min, vr.budget_max, p50);
      calculations.push({ calc_id: 'C4', formula: 'budget_mid=(budget_min+budget_max)/2; gap=(budget_mid-BLS p50)/BLS p50*100', inputs_refs: ['REQ.budget_min', 'REQ.budget_max', kbId], result: C4 });
      let C1 = null; let C2 = null; let C3 = null;
      if (qualifying.length) {
        C1 = c1(qualifying);
        calculations.push({ calc_id: 'C1', formula: 'median of qualifying job-ad midpoints, midpoint=(min+max)/2', inputs_refs: qualifying.map((q) => q.id), result: C1 });
        C2 = c2(C1, p50);
        calculations.push({ calc_id: 'C2', formula: 'abs(C1 - BLS p50) / BLS p50 * 100', inputs_refs: ['C1', kbId], result: C2 });
      }
      if (live) {
        C3 = c3(live.p50, p50);
        calculations.push({ calc_id: 'C3', formula: 'abs(live BLS p50 - snapshot/dataset p50) / snapshot p50 * 100', inputs_refs: [live.id, kbId], result: C3 });
      }

      // ---- escalations (code only, thresholds from KB-COMP) ----
      const flags = [];
      if (C4 < th.E1_budget_gap_below_pct) flags.push({ code: 'E1', message: `Budget midpoint is ${fmtPct(C4)} vs BLS p50 ${fmtUsd(p50)} (below ${th.E1_budget_gap_below_pct}%). Plan two scenarios; hiring manager + compensation decision at Step 9.` });
      if (C4 > th.E2_budget_gap_above_pct) flags.push({ code: 'E2', message: `Budget midpoint is ${fmtPct(C4)} vs BLS p50 ${fmtUsd(p50)} (above +${th.E2_budget_gap_above_pct}%). Compensation review.` });
      if ((C2 ?? 0) > th.E3_disagreement_pct || (C3 ?? 0) > th.E3_disagreement_pct) flags.push({ code: 'E3', message: `Market evidence disagrees: C2=${C2 === null ? 'n/a' : fmtPct(C2)}, C3=${C3 === null ? 'n/a' : fmtPct(C3)} (> ${th.E3_disagreement_pct}%).` });
      if (qualifying.length < th.E4_min_qualifying_job_ads) flags.push({ code: 'E4', message: `Only ${qualifying.length} qualifying job ad(s); ${th.E4_min_qualifying_job_ads} are needed for the cross-check.` });
      if (chosen.area.level !== 'metro') flags.push({ code: 'AREA_FALLBACK', message: `No metro figures for ${vr.location.city}, ${vr.location.state}; using ${chosen.area.level} figures (${chosen.area.name}).` });

      const ref = (v) => (num(v) === null ? null : { value: v, ref: kbId });
      const output = {
        soc_code: chosen.soc,
        area: { code: chosen.area.code, name: chosen.area.name, level: chosen.area.level },
        bls: { p25: ref(chosen.figures.p25), p50: { value: p50, ref: kbId }, p75: ref(chosen.figures.p75), url: labor.meta.url, table_date: labor.meta.table_date },
        job_ads: qualifying.map((q) => ({ url: q.url, title: q.title, location: q.location, posted_date: q.posted_date, min: { value: q.min, ref: q.id }, max: { value: q.max, ref: q.id } })),
        notes: [
          `Occupation ${chosen.soc} ${chosen.title} (match: ${chosen.match}); area ${chosen.area.name} (${chosen.area.level}).`,
          labor.meta.fallback ? `BLS figures from the ${kbId} snapshot (${labor.meta.label}) because the local OEWS dataset is not installed.` : `BLS figures from the local OEWS dataset (${labor.meta.label}).`,
          `C4 budget gap ${fmtPct(C4)}${C1 !== null ? `; C1 job-ad median ${fmtUsd(C1)}; C2 ${fmtPct(C2)}` : ''}${C3 !== null ? `; C3 ${fmtPct(C3)}` : ''}.`,
          `${qualifying.length} qualifying job ad(s)${dropped.length ? `, ${dropped.length} source(s) dropped by fitness checks` : ''}.`,
          typeof out.notes === 'string' && out.notes ? `Agent: ${out.notes}` : '',
        ].filter(Boolean).join(' '),
      };
      return {
        output, sources, calculations, flags_raised: flags,
        summary: `Market pay: ${chosen.soc} in ${chosen.area.name}; p50 ${fmtUsd(p50)}; C4 ${fmtPct(C4)}; ${qualifying.length} qualifying ads${flags.length ? `; flags ${flags.map((f) => f.code).join(', ')}` : ''}.`,
        retrieved: { occupation_options: options.map(({ soc, title, match, area }) => ({ soc, title, match, area: area.name })), chosen_soc: chosen.soc, labor_source: labor.kind, labor_kb: kbId, dropped_sources: dropped },
      };
    },
  };
}
