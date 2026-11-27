// Step 7 - Planner (Member 3). Section 7, 21.4 and 21.6 (C6-C8), 21.7 (E7).
// The agent proposes phases and scenarios; code derives the timeline, cost and recruiter hours (see calc.mjs).
import { checkOutputKeys } from '../../../contracts/index.mjs';
import { SchemaError } from '../../orchestrator/errors.mjs';
import { evaluateSource, allPassed, sourceRecord, sourceIdAllocator } from '../m2common/fitness.mjs';
import { obj, text, number, numeric, numberValue, arr, ref, enforcePlanningScope, traced, knownRef, required, agentDef } from '../m3common/helpers.mjs';
import { wholeWeeks, MAX_PLANNING_WEEKS, totalWeeks, computePlanning } from './calc.mjs';

export { computePlanning };

export function validatePlanner(o, requiresTwoScenarios=false) {
  const e=checkOutputKeys(7,o); if(e.length) return e;
  if(!o.phases?.length || !arr(o.phases,p=>obj(p)&&text(p.name)&&wholeWeeks(p.weeks)&&ref(p.basis_ref))) e.push('phases require name, nonnegative whole weeks, valid basis_ref');
  else if (totalWeeks(o.phases) > MAX_PLANNING_WEEKS) e.push('Planning timeline exceeds 520 weeks');
  if(!obj(o.recruiter_hours_basis)) e.push('recruiter_hours_basis must be object');
  if(!arr(o.benchmarks,b=>obj(b)&&text(b.metric)&&numberValue(b.value)>=0&&text(b.url))) e.push('benchmarks require metric,value,url');
  if(!Array.isArray(o.scenarios)||(requiresTwoScenarios&&o.scenarios.length<2)) e.push('scenarios missing or insufficient for unresolved budget gap');
  return e;
}

/**
 * Live models often write the recruiter-hours basis as a sentence. It is a narrative note only (nothing reads it; the
 * hours and rates come from KB-COST-v2 in code), so a non-empty string is wrapped into the object shape unchanged.
 * Anything else is left alone for the real check to reject. Returns a copy and the list of what was normalized.
 */
export function normalizePlanner(output) {
  if (!output || typeof output !== 'object' || Array.isArray(output)) return { output, applied: [] };
  const out = { ...output }; const applied = [];
  if (typeof out.recruiter_hours_basis === 'string' && out.recruiter_hours_basis.trim()) {
    out.recruiter_hours_basis = { source: 'KB-COST-v2', notes: out.recruiter_hours_basis.trim() };
    applied.push('recruiter_hours_basis text to {source,notes}');
  }
  return { output: out, applied };
}

export function createStep7(){
  return agentDef(7,'Planner',['KB-COST-v2','KB-SRC-v1'],o=>validatePlanner(o),async ctx=>{
    const upstream=required(ctx,[2,5,6]);
    const costs=ctx.kb.get('KB-COST-v2').content;
    const request = required(ctx,[1])[1].validated_request;
    const policy = costs.planning;
    const hoursAssumptions = Array.isArray(policy?.hours) ? policy.hours.map(h => ({ ...h, ref: 'KB-COST-v2' })) : [];
    const channelCost = numberValue(ctx.calculations().find(c => c.calc_id === 'C5')?.result);
    const hourlyRate = numberValue(policy?.hourly_rate);
    const otherPerHire = numberValue(policy?.other_per_hire);
    if (!hoursAssumptions?.length || !hoursAssumptions.every(h => number(h.hours) && h.hours >= 0 &&
      typeof h.per_hire === 'boolean') || ![channelCost, hourlyRate, otherPerHire].every(v => number(v) && v >= 0) ||
      !Number.isInteger(request?.headcount) || request.headcount < 1) {
      throw new Error('Planner requires a valid normalized request, persisted C5 and KB-COST-v2 planning assumptions');
    }
    const openBudget=ctx.openFlags().some(f=>f.code==='E1');
    const response=await ctx.callModel({inputs:{requested_start_date:request.requested_start_date,pay:upstream[2],sourcing:upstream[5],interviews:upstream[6],cost_assumptions:costs,requires_two_scenarios:openBudget}});
    const { output: normalizedOutput, applied: normalized } = normalizePlanner(response.output);
    response.output = normalizedOutput;
    enforcePlanningScope(ctx, response.output);
    const errors=validatePlanner(response.output,openBudget);if(errors.length) throw new SchemaError(errors);
    // Agent-supplied external benchmarks must pass SF-1..4 in deterministic code.
    const policySources=ctx.kb.get('KB-SRC-v1');
    const nextSourceId=sourceIdAllocator(ctx.registeredSources());
    const acceptedSources=[]; const dropped=[];
    for(const raw of response.sources ?? []){
      const cand = { ...raw, confirmed_by_listed: false, retrieved_at: raw?.retrieved_at ?? ctx.now.toISOString() };
      const assessment=evaluateSource('cost',cand,{kbSrc:policySources,now:ctx.now});
      if(!allPassed(assessment.passed_tests)) { dropped.push({ url: raw?.url ?? null, reasons: assessment.reasons }); continue; }
      acceptedSources.push(sourceRecord(nextSourceId(),cand,assessment,7));
    }
    // A benchmark whose source did not pass SF-1..4 is dropped and logged (Section 15.4.6), never trusted and never a
    // reason to fail the step: the plan itself rests on KB-COST-v2 in code. KB figures restated as "benchmarks" land here too.
    const droppedBenchmarks = [];
    const benchmarks = response.output.benchmarks.flatMap(benchmark => {
      const source = acceptedSources.find(s => s.url === benchmark.url);
      if (!source) { droppedBenchmarks.push({ metric: benchmark.metric, url: benchmark.url, reason: 'No SF-1..4-approved source for this benchmark; not used' }); return []; }
      return [{ ...benchmark, value: numeric(numberValue(benchmark.value), source.source_id) }];
    });
    if (response.output.phases.some(phase => !knownRef(ctx, phase.basis_ref, request) &&
      !acceptedSources.some(source => source.source_id === phase.basis_ref))) {
      throw new SchemaError(['Planner phase references unknown evidence']);
    }
    const phases = response.output.phases.map(phase => ({ ...phase,
      weeks: traced(ctx, phase.weeks, phase.basis_ref, request, `Phase ${phase.name} weeks`) }));
    const computed = computePlanning({
      phases, hoursAssumptions, headcount: request.headcount,
      hourlyRate, channelCost, otherPerHire, planningDate: ctx.run.created_at.slice(0, 10),
      requestedStartDate: request.requested_start_date,
    });
    return {output:{...response.output,phases,benchmarks},retrieved:{dropped_sources:dropped,kb_policy:'KB-COST-v2',normalized,dropped_benchmarks:droppedBenchmarks},calculations:computed.calculationRecords,flags_raised:computed.flags,sources:acceptedSources,summary:`Planner: projected start ${computed.calculated.C6.projected_start}; C7/C8 calculated in code.`};
  });
}
