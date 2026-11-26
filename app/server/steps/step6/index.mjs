// Step 6 - Interview Designer (Member 3). Section 7 and 21.4.
// The agent proposes stages, skill-mapped questions and a 1-5 rubric. Code checks skill coverage, approved stages and
// formats from KB-INT-v1, wraps durations as traceable numbers, and drops (and logs) ungoverned sources.
import { checkOutputKeys } from '../../../contracts/index.mjs';
import { SchemaError } from '../../orchestrator/errors.mjs';
import { obj, text, arr, ref, numberValue, enforcePlanningScope, traced, knownRef, required, agentDef } from '../m3common/helpers.mjs';

export function validateInterview(o, skills=[], standards=null) {
  const e = checkOutputKeys(6,o); if(e.length) return e;
  if(!o.stages?.length || !arr(o.stages,s=>obj(s)&&text(s.name)&&numberValue(s.duration_min)>0&&Array.isArray(s.interviewers)&&s.interviewers.every(text))) e.push('stages must contain name, positive duration_min, interviewers[]');
  if(!arr(o.questions,q=>obj(q)&&text(q.skill)&&text(q.stage)&&text(q.text)&&text(q.format))) e.push('questions must contain skill,stage,text,format');
  if(!arr(o.rubric,r=>obj(r)&&text(r.skill)&&obj(r.anchors)&&[1,2,3,4,5].every(k=>text(r.anchors[k])))) e.push('rubric requires anchors 1..5');
  if(!arr(o.removed,r=>obj(r)&&text(r.text)&&text(r.reason)&&(r.source_ref===null||ref(r.source_ref)))) e.push('removed must contain text,reason,source_ref');
  if (e.length) return e;
  const stageNames = new Set((o.stages??[]).map(s=>s.name));
  for(const q of o.questions??[]) { if(skills.length && !skills.includes(q.skill)) e.push(`question unapproved skill: ${q.skill}`); if(!stageNames.has(q.stage)) e.push(`question unknown stage: ${q.stage}`); }
  for(const skill of skills) { if(!(o.questions??[]).some(q=>q.skill===skill)) e.push(`skill not covered by question: ${skill}`); if(!(o.rubric??[]).some(r=>r.skill===skill)) e.push(`skill not covered by rubric: ${skill}`); }
  for(const r of o.rubric??[]) if(skills.length && !skills.includes(r.skill)) e.push(`rubric unapproved skill: ${r.skill}`);
  if(standards?.allowed_formats) for(const q of o.questions??[]) if(!standards.allowed_formats.includes(q.format)) e.push(`unapproved question format: ${q.format}`);
  if(standards?.stages) for(const s of o.stages??[]) if(!standards.stages.includes(s.name)) e.push(`unapproved interview stage: ${s.name}`);
  return e;
}

export function createStep6() {
  return agentDef(6,'Interview Designer',['KB-INT-v1','KB-SRC-v1'],o=>validateInterview(o),async ctx=>{
    const upstream=required(ctx,[3,4]);
    const openEscalations = ctx.openFlags().filter(f => ['E5', 'E6'].includes(f.code));
    const posting=upstream[3]; const skills=[...new Set([...(posting.required??[]),...(posting.preferred??[])])];
    const standards=ctx.kb.get('KB-INT-v1').content;
    const response=await ctx.callModel({open_escalations:openEscalations,inputs:{posting,posting_review:upstream[4],interview_standards:standards,skills}});
    enforcePlanningScope(ctx, response.output);
    const errors=validateInterview(response.output,skills,standards);if(errors.length) throw new SchemaError(errors);
    if (response.output.removed.some(item => item.source_ref !== null &&
      !knownRef(ctx, item.source_ref, ctx.upstream(1)?.validated_request))) {
      throw new SchemaError(['Interview removed item references unknown evidence']);
    }
    // KB-SRC-v1 currently has no interview evidence category (Section 14A.5 requires one). An ungoverned website
    // citation is never approved: it is dropped and logged (Section 15.4.6), never replaced by model memory and
    // never a reason to fail the step. Member 2/Compliance Reviewer must version KB-SRC to enable interview sources.
    const dropped = (response.sources ?? []).map(src => ({ url: src?.url ?? null,
      reasons: ['No approved interview source category in KB-SRC-v1; source not used'] }));
    const request = ctx.upstream(1)?.validated_request;
    const stages = response.output.stages.map(stage => ({ ...stage,
      duration_min: traced(ctx, stage.duration_min, 'KB-INT-v1', request, `Stage ${stage.name} duration_min`) }));
    return {output:{...response.output, stages},sources:[],summary:'Interview stages, skill mapping and 1–5 scoring rubric validated (no external factual claims).',
      retrieved:{ dropped_sources: dropped, kb_policy: 'KB-INT-v1' }};
  });
}
