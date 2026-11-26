// Step 7 deterministic calculations C6-C8 and E7 (Member 3). Section 21.6 and 21.7. All arithmetic is code, never the agent.
import { obj, number, numeric, numberValue, arr, ref } from '../m3common/helpers.mjs';

export const wholeWeeks = v => Number.isSafeInteger(numberValue(v)) && numberValue(v) >= 0;
// Bound the generated weekly schedule to ten years.
export const MAX_PLANNING_WEEKS = 520;
export const totalWeeks = phases => phases.reduce((n, p) => n + numberValue(p.weeks), 0);

export function computePlanning({phases, hoursAssumptions, headcount, hourlyRate, channelCost, otherPerHire=0, costPolicyRef='KB-COST-v2', planningDate, requestedStartDate}) {
  if(!Array.isArray(phases)||!phases.length) throw new Error('No approved phases');
  if(!arr(phases,p=>obj(p)&&wholeWeeks(p.weeks)&&ref(p.basis_ref))) throw new Error('Phase weeks need approved basis reference');
  if (totalWeeks(phases) > MAX_PLANNING_WEEKS) throw new Error('Planning timeline exceeds 520 weeks');
  if(!Array.isArray(hoursAssumptions)||!arr(hoursAssumptions,h=>obj(h)&&number(h.hours)&&h.hours>=0&&typeof h.per_hire==='boolean'&&ref(h.ref))) throw new Error('Approved KB-COST hours assumptions are required');
  if(!Number.isInteger(headcount)||headcount<1||!number(hourlyRate)||hourlyRate<0||!number(channelCost)||channelCost<0||!number(otherPerHire)||otherPerHire<0) throw new Error('Missing/invalid approved cost inputs');
  const start = new Date(`${planningDate}T00:00:00Z`);
  if(!Number.isFinite(start.getTime())) throw new Error('Invalid planning date');
  let totalDays=0;
  const timeline=phases.map(p=>{const from=new Date(start.getTime()+totalDays*86400000).toISOString().slice(0,10);const days=numberValue(p.weeks)*7;totalDays+=days;const to=new Date(start.getTime()+totalDays*86400000).toISOString().slice(0,10);return {name:p.name,weeks:numberValue(p.weeks),from,to,basis_ref:p.basis_ref};});
  const projectedStart = new Date(start.getTime()+totalDays*86400000).toISOString().slice(0,10);
  const week_by_week = [];
  for (const phase of timeline) {
    for (let offset = 0; offset < phase.weeks; offset++) {
      const from = Date.parse(phase.from) + offset * 7 * 86400000;
      week_by_week.push({
        week: week_by_week.length + 1,
        phase: phase.name,
        from: new Date(from).toISOString().slice(0,10),
        to: new Date(from + 7 * 86400000).toISOString().slice(0,10),
      });
    }
  }
  const schedule = { projected_start: projectedStart, timeline, week_by_week };
  const hours=hoursAssumptions.reduce((sum,h)=>sum+h.hours*(h.per_hire?headcount:1),0);
  const cost=channelCost+hours*hourlyRate+otherPerHire;
  return {calculated:{C6:schedule,C7:numeric(cost,'C7'),C8:numeric(hours,'C8')},calculationRecords:[
    {calc_id:'C6',formula:'planning_date + SUM(phase.weeks)*7 calendar days',inputs_refs:[...new Set(phases.map(p=>p.basis_ref)),'REQ.requested_start_date'],result:schedule},
    {calc_id:'C8',formula:'SUM(hours per activity * (per_hire ? headcount : 1))',inputs_refs:[...new Set(hoursAssumptions.map(h=>h.ref)),'REQ.headcount'],result:hours},
    {calc_id:'C7',formula:'C5 + C8*recruiter_hourly_rate + other_per_hire',inputs_refs:['C5','C8',costPolicyRef],result:cost}],
    flags:requestedStartDate&&projectedStart>requestedStartDate?[{code:'E7',message:`Projected start ${projectedStart} is after requested ${requestedStartDate}; hiring manager must decide.`}]:[]};
}
