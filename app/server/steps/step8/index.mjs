// Step 8 - Red-Team Critic (Member 3). Section 7 and 21.4. Reviews Steps 1-7; may send one of Steps 2-7 back.
// Code (the orchestrator) enforces the per-step send-back counter, the dependency rerun and E8.
import { checkOutputKeys } from '../../../contracts/index.mjs';
import { SchemaError } from '../../orchestrator/errors.mjs';
import { obj, text, arr, enforcePlanningScope, required, agentDef } from '../m3common/helpers.mjs';

export function validateCritic(o) {
  const e=checkOutputKeys(8,o); if(e.length) return e;
  if(!['approve','send_back'].includes(o.verdict)) e.push('verdict must be approve or send_back');
  if(o.verdict==='send_back'&&(!Number.isInteger(o.step)||o.step<2||o.step>7||!text(o.issue))) e.push('send_back requires target step 2..7 and issue');
  if(o.verdict==='approve'&&o.step!==null) e.push('approve step must be null');
  if(!arr(o.checks,c=>obj(c)&&text(c.name)&&['pass','fail','warning'].includes(c.result)&&text(c.note))) e.push('checks must be [{name,result:pass|fail|warning,note}]');
  if(o.verdict==='approve' && Array.isArray(o.checks) && o.checks.some(c=>c?.result==='fail')) e.push('approve cannot contain a failed check');
  return e;
}

export function createStep8(){
  return agentDef(8,'Red-Team Critic',[],validateCritic,async ctx=>{
    const upstream=required(ctx,[1,2,3,4,5,6,7]);
    const openFlags = ctx.openFlags();
    const response = await ctx.callModel({
      open_escalations: openFlags.filter(f => /^E[1-8]$/.test(f.code)),
      inputs: { accepted_steps: upstream, calculations: ctx.calculations(), sources: ctx.registeredSources(),
        latest_posting_review: ctx.latestResult(4), open_flags: openFlags, review_only_no_new_facts: true },
    });
    enforcePlanningScope(ctx, response.output);
    const errors=validateCritic(response.output);if(errors.length) throw new SchemaError(errors);
    if(response.sources?.length) throw new SchemaError(['Critic is not permitted to add web sources']);
    return {output:response.output,stepStatus:response.output.verdict==='send_back'?'sent_back':'passed',summary:response.output.verdict==='approve'?'Critic approved prior steps.':`Critic requested Step ${response.output.step} revision (requires shared orchestrator rerun mechanism).`};
  });
}
