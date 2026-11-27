// Member 3 Handoff C integration evidence. Everything here is MOCK MODE, not live-model proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import {makeApp, validRequest} from './helpers.mjs';
import { step6MockResponder } from '../server/steps/step6/mock.mjs';
import { step7MockResponder } from '../server/steps/step7/mock.mjs';
import { step4MockResponder } from "../server/steps/step4/mock.mjs";
import {listFixtures} from '../server/kb/fixtures.mjs';

async function through8(app,id='T1'){
 const req=listFixtures(app.kb).find(x=>x.id===id).request;
 const owner={username:'run_owner',role:'run_owner'};
 const {run}=app.orchestrator.createRun({actor:owner,request:req,test_case_id:id});
 for(let i=0;i<18;i++){
  const current=app.store.getRun(run.run_id);
  if(!['created','running'].includes(current.status)) break;
  await app.orchestrator.advance(run.run_id,owner);
 }
 return app.store.getRun(run.run_id);
}

test('T1: Steps 1-8 reach awaiting_human; Step 6 skills, 7 deterministic C6-8, 8 critic are persisted',async()=>{
 const a=await makeApp();
 try{
  const r=await through8(a);
  assert.equal(r.status,'awaiting_human'); assert.equal(r.current_step,9);
  assert.ok(a.store.getCurrentResult(r.run_id,6).output.questions.length>=4);
  assert.equal(a.store.getCurrentResult(r.run_id,8).output.verdict,'approve');
  const c=Object.fromEntries(a.store.currentCalculations(r.run_id).map(x=>[x.calc_id,x.result]));
  assert.equal(c.C6.timeline[0].from, r.created_at.slice(0, 10));
  assert.equal(c.C6.week_by_week.length, 6);
  assert.equal(c.C7, c.C5 + 15 * 50);
  assert.equal(c.C8, 15);
  assert.ok(a.store.listFlags(r.run_id).some(f=>f.code==='E5'&&f.status==='open'));
 }finally{await a.close();}
});

test('T2: E1 requires both Hiring Manager and Compensation Reviewer; signoff blocks until governed flags resolved',async()=>{
 const a=await makeApp();
 try{
  const r=await through8(a,'T2');assert.equal(r.status,'awaiting_human');
  const flags=a.store.listFlags(r.run_id);const e1=flags.find(x=>x.code==='E1');const e5=flags.find(x=>x.code==='E5');
  assert.ok(e1&&e5);
  const owner={username:'run_owner',role:'run_owner'};
  assert.throws(()=>a.orchestrator.signOffHuman(r.run_id,owner,'Reviewed'),x=>x.code==='OPEN_ESCALATIONS');
  assert.throws(()=>a.orchestrator.decideHuman(r.run_id,{username:'viewer',role:'viewer'},{escalation_id:e1.flag_id,decision:'approve',reason:'not authorized'}),x=>x.code==='HUMAN_DECISION_INVALID');
  a.orchestrator.decideHuman(r.run_id,{username:'hiring_manager',role:'hiring_manager'},{escalation_id:e1.flag_id,decision:'approve',reason:'Budget reviewed'});
  assert.equal(a.store.listFlags(r.run_id).find(x=>x.flag_id===e1.flag_id).status,'open');
  a.orchestrator.decideHuman(r.run_id,{username:'compensation_reviewer',role:'compensation_reviewer'},{escalation_id:e1.flag_id,decision:'approve',reason:'Pay reviewed'});
  assert.equal(a.store.listFlags(r.run_id).find(x=>x.flag_id===e1.flag_id).status,'cleared');
  a.orchestrator.decideHuman(r.run_id,{username:'compliance_reviewer',role:'compliance_reviewer'},{escalation_id:e5.flag_id,decision:'approve',reason:'Reviewed fictional posting concerns; requires official source before real use'});
  const signed=a.orchestrator.signOffHuman(r.run_id,owner,'Approved fictional classroom plan');
  assert.equal(signed.run.current_step,10);assert.equal(signed.run.status,'running');
  assert.deepEqual(signed.result.output.decisions.map(d => d.escalation_id), ['E1', 'E1', 'E5', 'FINAL_SIGNOFF']);
  assert.equal(a.providers.mock.calls.some(call => call.step === 9), false);
  assert.equal(a.store.getCurrentResult(r.run_id,9).model_id,null);
 }finally{await a.close();}
});

test('T4: impossible requested start creates E7; only Hiring Manager can decide E7',async()=>{
 const a=await makeApp();
 try{
  const r=await through8(a,'T4');
  const e7=a.store.listFlags(r.run_id).find(x=>x.code==='E7');assert.ok(e7);
  assert.throws(()=>a.orchestrator.decideHuman(r.run_id,{role:'run_owner',username:'run_owner'},{escalation_id:e7.flag_id,decision:'approve',reason:'No'}),x=>x.code==='HUMAN_DECISION_INVALID');
  a.orchestrator.decideHuman(r.run_id,{role:'hiring_manager',username:'hiring_manager'},{escalation_id:e7.flag_id,decision:'approve',reason:'Accept forecast timing variance'});
  assert.equal(a.store.listFlags(r.run_id).find(x=>x.flag_id===e7.flag_id).status,'cleared');
 }finally{await a.close();}
});

test('Human Checkpoint API uses logged-in session role, not submitted client role',async()=>{
 const a=await makeApp();
 try{
  const r=await through8(a,'T1');
  const f=a.store.listFlags(r.run_id).find(x=>x.code==='E5');
  const viewer=await a.login('viewer');
  const invalid=await a.api('POST',`/api/runs/${r.run_id}/decisions`,{cookie:viewer,body:{escalation_id:f.flag_id,decision:'approve',reason:'For demonstration',role:'compliance_reviewer'}});
  assert.notEqual(invalid.status,200);
  const comp=await a.login('compliance_reviewer');
  const denied=await a.api('POST',`/api/runs/${r.run_id}/decisions`,{cookie:comp,body:{escalation_id:f.flag_id,decision:'approve',reason:'',role:'run_owner'}});
  assert.equal(denied.status,403);
  const good=await a.api('POST',`/api/runs/${r.run_id}/decisions`,{cookie:comp,body:{escalation_id:f.flag_id,decision:'approve',reason:'Fictional classroom review complete',role:'run_owner'}});
  assert.equal(good.status,200);
 }finally{await a.close();}
});

test('Critic send-back to sourcing re-runs 5 and 7 but preserves independent Interview Designer (6)',async()=>{
 const a=await makeApp();
 try{
  let first=true;
  a.providers.mock.registerResponder(8,()=>{
   const send=first;first=false;
   return {output:{verdict:send?'send_back':'approve',step:send?5:null,issue:send?'Verify sourcing choice':null,checks:[{name:'Consistency',result:send?'fail':'pass',note:send?'Recheck sourcing':'Verified'}]}};
  });
  const r=await through8(a,'T1');
  assert.equal(r.status,'awaiting_human');
  assert.equal(a.store.listStepResults(r.run_id,5).filter(x=>x.status==='passed').length,2);
  assert.equal(a.store.listStepResults(r.run_id,6).filter(x=>x.status==='passed').length,1);
  assert.equal(a.store.listStepResults(r.run_id,7).filter(x=>x.status==='passed').length,2);
  assert.equal(a.store.listStepResults(r.run_id,8).filter(x=>x.status==='sent_back').length,1);
  assert.equal(a.store.getCurrentResult(r.run_id,8).output.verdict,'approve');
 }finally{await a.close();}
});

test('E7 authorized date change saves request, logs edit and reruns only Planner/Critic',async()=>{
 const a=await makeApp();
 try{
  const r=await through8(a,'T4');
  const f=a.store.listFlags(r.run_id).find(f=>f.code==='E7');
  const later = new Date(Date.parse(r.created_at) + 95 * 86_400_000).toISOString().slice(0, 10);
  const result=a.orchestrator.decideHuman(r.run_id,{username:'hiring_manager',role:'hiring_manager'},
    {escalation_id:f.flag_id,decision:'change',reason:'Agree to a realistic later requested date',new_value:later});
  assert.equal(result.run.status,'running'); assert.equal(result.run.current_step,7);
  assert.equal(a.store.getRun(r.run_id).request.requested_start_date,later);
  assert.equal(a.store.listHumanEdits(r.run_id).length,1);
  assert.equal(a.store.getCurrentResult(r.run_id,7),null);
  assert.equal(a.store.listFlags(r.run_id).find(flag => flag.flag_id === f.flag_id).status, 'open');
  const owner={username:'run_owner',role:'run_owner'};
  await a.orchestrator.advance(r.run_id,owner);await a.orchestrator.advance(r.run_id,owner);
  assert.equal(a.store.getRun(r.run_id).status,'awaiting_human');
  assert.equal(a.store.listStepResults(r.run_id,6).filter(x=>x.status==='passed').length,1);
  assert.equal(a.store.listStepResults(r.run_id,7).filter(x=>x.status==='passed').length,2);
  assert.equal(a.store.listFlags(r.run_id).filter(f=>f.code==='E7'&&f.status==='open').length,0);
 }finally{await a.close();}
});

test('E1 budget change requires matching approvals by both roles and re-runs pay research',async()=>{
 const a=await makeApp();
 try{
  const r=await through8(a,'T2');
  const f=a.store.listFlags(r.run_id).find(x=>x.code==='E1');const price={budget_min:83000,budget_max:99000};
  const first=a.orchestrator.decideHuman(r.run_id,{username:'hiring_manager',role:'hiring_manager'},{escalation_id:f.flag_id,decision:'change',reason:'Request market-aligned budget',new_value:price});
  assert.equal(first.run.status,'awaiting_human');
  // The reviewers may disagree for now; the escalation stays open and either may revise until both agree.
  const other=a.orchestrator.decideHuman(r.run_id,{username:'compensation_reviewer',role:'compensation_reviewer'},{escalation_id:f.flag_id,decision:'change',reason:'Different proposed budget',new_value:{budget_min:85000,budget_max:100000}});
  assert.equal(other.run.status,'awaiting_human');
  assert.equal(a.store.listFlags(r.run_id).find(x=>x.flag_id===f.flag_id).status,'open');
  const second=a.orchestrator.decideHuman(r.run_id,{username:'compensation_reviewer',role:'compensation_reviewer'},{escalation_id:f.flag_id,decision:'change',reason:'Agree new range',new_value:price});
  assert.equal(a.store.listDecisions(r.run_id).filter(d=>d.escalation_id===f.flag_id).length,3); // history retained
  assert.equal(second.run.current_step,2);assert.equal(second.run.status,'running');
  assert.equal(a.store.getRun(r.run_id).request.budget_min,83000);
  assert.equal(a.store.listHumanEdits(r.run_id).length,1);
  assert.equal(a.store.getCurrentResult(r.run_id,2),null);
  const owner={username:'run_owner',role:'run_owner'};
  for(let i=0;i<15;i++){
   const now=a.store.getRun(r.run_id);if(now.status!=='running')break;
   await a.orchestrator.advance(r.run_id,owner);
  }
  assert.equal(a.store.getRun(r.run_id).status,'awaiting_human');
  assert.equal(a.store.listStepResults(r.run_id,2).filter(x=>x.status==='passed').length,2);
  assert.equal(a.store.getCurrentResult(r.run_id,3).output.pay_range.min.value,83000);
  assert.equal(a.store.listFlags(r.run_id).filter(f=>f.code==="E1" && f.status==="open").length,0);
 }finally{await a.close();}
});

test('E8: third send-back pauses for Run Owner; approved correction re-runs targeted step',async()=>{
 const a=await makeApp();
 try{
  let n=0;
  a.providers.mock.registerResponder(8,()=>{n++;return {output:{verdict:n<=3?'send_back':'approve',step:n<=3?7:null,issue:n<=3?'Review timeline':null,checks:[{name:'Planning check',result:n<=3?'fail':'pass',note:'Review cycle'}]}};});
  const feedback = [];
  a.providers.mock.registerResponder(7, env => { feedback.push(env.inputs.critic_feedback); return step7MockResponder(env); });
  const r=await through8(a,'T1');assert.equal(r.status,'awaiting_human');
  const e8=a.store.listFlags(r.run_id).find(x=>x.code==='E8');assert.ok(e8);
  assert.equal(a.store.listStepResults(r.run_id,8).filter(x=>x.status==='sent_back').length,3);
  assert.throws(()=>a.orchestrator.signOffHuman(r.run_id,{username:'run_owner',role:'run_owner'},'Approve'),x=>['OPEN_ESCALATIONS','CRITIC_NOT_APPROVED'].includes(x.code));
  const next=a.orchestrator.decideHuman(r.run_id,{username:'run_owner',role:'run_owner'},
   {escalation_id:e8.flag_id,decision:'approve',reason:'Review complete; authorize correction cycle'});
  assert.equal(next.run.current_step,7);assert.equal(next.run.status,'running');
  const owner={username:'run_owner',role:'run_owner'};
  await a.orchestrator.advance(r.run_id,owner);await a.orchestrator.advance(r.run_id,owner);
  assert.equal(a.store.getRun(r.run_id).status,'awaiting_human');
  assert.equal(a.store.getCurrentResult(r.run_id,8).output.verdict,'approve');
  assert.deepEqual(feedback, [undefined, 'Review timeline', 'Review timeline', 'Review timeline']);
  assert.ok(a.store.listLogs(r.run_id).some(log => log.step === 8 && log.flags_raised.includes('E8')));
 }finally{await a.close();}
});

test('E6 escalated posting reaches the Human Checkpoint with E6 still open', async () => {
  const app = await makeApp();
  try {
    app.providers.mock.registerResponder(4, (env) => ({
      output: { ...step4MockResponder()(env).output, verdict: "revise", fixes: [{ text_span: "Growth", suggestion: "Clarify the role", source_ref: "KB-LANG-v1" }] },
    }));
    const run = await through8(app);
    assert.equal(run.status, 'awaiting_human');
    assert.equal(app.store.getCurrentResult(run.run_id, 6).status, 'passed');
    assert.ok(app.store.listFlags(run.run_id).some(f => f.code === 'E6' && f.status === 'open'));
  } finally { await app.close(); }
});

test('Critic cannot persist an approval with a failed check', async () => {
  const app = await makeApp();
  try {
    app.providers.mock.registerResponder(8, () => ({
      output: { verdict: 'approve', step: null, issue: null,
        checks: [{ name: 'Trace', result: 'fail', note: 'Evidence missing' }] },
    }));
    await assert.rejects(through8(app), /Step 8 failed \(SCHEMA_INVALID\)/);
  } finally { await app.close(); }
});

test('Reject is logged and blocks other decisions and Step 10', async () => {
  const app = await makeApp();
  try {
    const run = await through8(app, 'T2');
    const reviewer = await app.login('hiring_manager');
    const owner = await app.login('run_owner');
    const path = `/api/runs/${run.run_id}`;
    const response = await app.api('POST', path + '/decisions', {
      cookie: reviewer, body: { escalation_id: 'E1', decision: 'reject', reason: 'Budget cannot support the fictional hire' },
    });
    assert.equal(response.status, 200);
    assert.equal(response.body.run.status, 'awaiting_human');
    assert.equal(response.body.flags.find(flag => flag.code === 'E1').status, 'open');
    const signoff = await app.api('POST', path + '/signoff', { cookie: owner, body: { reason: 'Reviewed' } });
    assert.equal(signoff.body.error.code, 'REJECTED');
    assert.equal(app.store.getCurrentResult(run.run_id, 9), null);
    assert.equal(app.store.getRun(run.run_id).current_step, 9);
  } finally { await app.close(); }
});

test('G4 K3: viewer spoof denied, compliance confirms, and dismissal of a false positive uses no Step 1 model call', async () => {
  const app = await makeApp();
  try {
    const owner = { username: 'run_owner', role: 'run_owner' };
    const g4 = listFixtures(app.kb).find(f => f.id === 'G4');
    const start = async (request) => {
      const { run } = app.orchestrator.createRun({ actor: owner, request });
      const { run: stopped } = await app.orchestrator.advance(run.run_id, owner);
      assert.equal(stopped.status, 'killed');
      return `/api/runs/${run.run_id}/k3-review`;
    };
    const candidate = await start(g4.request);
    const viewer = await app.login('viewer');
    const compliance = await app.login('compliance_reviewer');
    const confirm = { decision: 'confirm', reason: 'Fixture is out of scope', role: 'compliance_reviewer' };
    assert.equal((await app.api('POST', candidate, { cookie: viewer, body: confirm })).status, 404);
    assert.equal((await app.api('POST', candidate, { cookie: compliance, body: { ...confirm, reason: '' } })).status, 400);
    const confirmed = await app.api('POST', candidate, { cookie: compliance, body: confirm });
    assert.equal(confirmed.body.run.status, 'killed');
    assert.equal(confirmed.body.flags.find(f => f.code === 'K3').cleared_by, 'compliance_reviewer');
    assert.equal((await app.api('POST', candidate, { cookie: compliance, body: { ...confirm, decision: 'dismiss' } })).status, 409);
    const falsePositive = await start(validRequest(77, { reason_for_hire: 'Candidate Experience Survey reporting workload' }));
    const resumed = await app.api('POST', falsePositive, {
      cookie: compliance, body: { decision: 'dismiss', reason: 'Survey is the name of the program' },
    });
    assert.equal(resumed.status, 200);
    assert.equal(resumed.body.run.current_step, 2);
    assert.equal(resumed.body.steps[0].status, 'passed');
    assert.equal(app.providers.mock.calls.length, 0);
  } finally { await app.close(); }
});

test('Step 6 accepts the survey title but stops on a named candidate and discards flagged output', async () => {
  const app = await makeApp();
  try {
    let person = false;
    app.providers.mock.registerResponder(6, env => {
      const result = step6MockResponder(env);
      result.output.questions[0].text = person ? 'Candidate: Jordan Rivera' : 'How would you design a Candidate Experience Survey?';
      return result;
    });
    assert.equal((await through8(app)).status, 'awaiting_human');
    person = true;
    const stopped = await through8(app);
    assert.equal(stopped.status, 'killed');
    assert.match(stopped.kill_reason, /^K3:/);
    assert.doesNotMatch(JSON.stringify(app.store.getCurrentResult(stopped.run_id, 6)), /Jordan Rivera/);
    assert.equal(app.store.getCurrentResult(stopped.run_id, 7), null);
    person = false;
    const owner = { username: 'run_owner', role: 'run_owner' };
    const resumed = app.orchestrator.reviewCandidateStop(stopped.run_id, owner, {
      decision: 'dismiss', reason: 'Synthetic test authorizes a fresh response',
    });
    assert.equal(resumed.current_step, 6);
    await app.orchestrator.advance(stopped.run_id, owner);
    assert.equal(app.store.getCurrentResult(stopped.run_id, 6).status, 'passed');
    assert.equal(app.store.listStepResults(stopped.run_id, 6).length, 2);
  } finally { await app.close(); }
});

test('Planner rejects malformed phases before calculation and registers no untraceable cost', async () => {
  const app = await makeApp();
  try {
    app.providers.mock.registerResponder(7, env => {
      const result = step7MockResponder(env);
      result.output.phases[0].weeks = { value: 0.5, ref: 'KB-COST-v2' };
      return result;
    });
    await assert.rejects(through8(app), /Step 7 failed \(SCHEMA_INVALID\)/);
    const [run] = app.store.listAllRuns();
    assert.equal(app.store.listStepResults(run.run_id, 7).length, 3);
    assert.ok(app.store.currentCalculations(run.run_id).every(c => !['C6', 'C7', 'C8'].includes(c.calc_id)));
  } finally { await app.close(); }
});

const HM={username:'hiring_manager',role:'hiring_manager'}, COMP={username:'compensation_reviewer',role:'compensation_reviewer'}, OWNER={username:'run_owner',role:'run_owner'};
const today=()=>new Date().toISOString().slice(0,10);
async function drive(app,id){for(let i=0;i<20;i++){const r=app.store.getRun(id);if(!['created','running'].includes(r.status))break;await app.orchestrator.advance(id,OWNER);}return app.store.getRun(id);}
async function start(app,fixture='T1'){const req=listFixtures(app.kb).find(x=>x.id===fixture).request;return app.orchestrator.createRun({actor:OWNER,request:req,test_case_id:fixture}).run.run_id;}

test('E1: reviewers who disagree can revise; an identical repeat is rejected without a duplicate row; both must finally agree',async()=>{
 const a=await makeApp();
 try{
  const r=await through8(a,'T2');const f=a.store.listFlags(r.run_id).find(x=>x.code==='E1');const price={budget_min:83000,budget_max:99000};
  a.orchestrator.decideHuman(r.run_id,HM,{escalation_id:'E1',decision:'approve',reason:'Accept the budget risk'});
  const c=a.orchestrator.decideHuman(r.run_id,COMP,{escalation_id:'E1',decision:'change',reason:'Raise to market',new_value:price});
  assert.equal(c.run.status,'awaiting_human'); // disagreement is not a deadlock and not a resolution
  assert.equal(a.store.listFlags(r.run_id).find(x=>x.flag_id===f.flag_id).status,'open');
  assert.throws(()=>a.orchestrator.decideHuman(r.run_id,COMP,{escalation_id:'E1',decision:'change',reason:'Same again',new_value:price}),x=>x.code==='DECISION_ALREADY_RECORDED');
  assert.equal(a.store.listDecisions(r.run_id).filter(d=>d.escalation_id===f.flag_id).length,2);
  const end=a.orchestrator.decideHuman(r.run_id,HM,{escalation_id:'E1',decision:'change',reason:'Agree with compensation',new_value:price});
  assert.equal(end.run.status,'running');assert.equal(end.run.current_step,2);
  assert.throws(()=>a.orchestrator.decideHuman(r.run_id,{username:'viewer',role:'viewer'},{escalation_id:'E1',decision:'approve',reason:'x'}),x=>['HUMAN_DECISION_INVALID','FLAG_NOT_OPEN','ILLEGAL_STATE'].includes(x.code));
 }finally{await a.close();}
});

test('Steps 6/7 persist numbers as traceable {value, ref}: plain model numbers are wrapped by code; unknown refs fail',async()=>{
 const a=await makeApp();
 try{
  a.providers.mock.registerResponder(6,env=>{const o=step6MockResponder(env);o.output.stages=o.output.stages.map(s=>({...s,duration_min:s.duration_min.value}));return o;});
  a.providers.mock.registerResponder(7,env=>{const o=step7MockResponder(env);o.output.phases=o.output.phases.map(p=>({...p,weeks:p.weeks.value}));return o;});
  const id=await start(a);const r=await drive(a,id);
  assert.equal(r.status,'awaiting_human');
  for(const st of a.store.getCurrentResult(id,6).output.stages) assert.deepEqual(Object.keys(st.duration_min).sort(),['ref','value']),assert.equal(st.duration_min.ref,'KB-INT-v1');
  for(const ph of a.store.getCurrentResult(id,7).output.phases) assert.equal(ph.weeks.ref,ph.basis_ref);
 }finally{await a.close();}
 const b=await makeApp();
 try{
  b.providers.mock.registerResponder(7,env=>{const o=step7MockResponder(env);o.output.phases[0].weeks={value:2,ref:'KB-NOT-THERE-v9'};return o;});
  const id=await start(b);await assert.rejects(()=>drive(b,id),x=>x.code==='STEP_FAILED');
  assert.equal(b.store.getRun(id).status,'failed');
 }finally{await b.close();}
});

test('Step 6 drops an ungoverned interview source (logged, none registered) instead of failing the step',async()=>{
 const a=await makeApp();
 try{
  a.providers.mock.registerResponder(6,env=>({...step6MockResponder(env),sources:[{url:'https://example-interview-blog.test/tips',page_date:today(),retrieved_at:new Date().toISOString(),figure_or_quote:'Use structured questions'}]}));
  const id=await start(a);const r=await drive(a,id);
  assert.equal(r.status,'awaiting_human');
  assert.equal(a.store.listSources(id).filter(s=>s.used_by_step===6).length,0);
  const entry=a.store.listLogs(id).find(l=>l.step===6);
  assert.match(JSON.stringify(entry.retrieved_json??entry.retrieved),/dropped_sources[^]*No approved interview source category/);
 }finally{await a.close();}
});

test('Step 7 external benchmarks: only an SF-1..4-approved source gets an S id and a traced value; failing sources are logged; unsupported benchmarks are dropped and logged',async()=>{
 const a=await makeApp();
 try{
  const good='https://www.shrm.org/benchmarks/time-to-fill';
  a.providers.mock.registerResponder(7,env=>{const o=step7MockResponder(env);o.output.benchmarks=[{metric:'Average time to fill (days)',value:44,url:good}];
   return {...o,sources:[{url:good,page_date:today(),retrieved_at:new Date().toISOString(),figure_or_quote:'Average time to fill: 44 days'},{url:'https://random-aggregator.test/fill',page_date:today(),retrieved_at:new Date().toISOString(),figure_or_quote:'41 days'}]};});
  const id=await start(a);const r=await drive(a,id);
  assert.equal(r.status,'awaiting_human');
  const srcs=a.store.listSources(id).filter(s=>s.used_by_step===7);assert.equal(srcs.length,1);assert.equal(srcs[0].url,good);
  const bench=a.store.getCurrentResult(id,7).output.benchmarks[0];assert.equal(bench.value.ref,srcs[0].source_id);assert.equal(bench.value.value,44);
  const entry=a.store.listLogs(id).filter(l=>l.step===7).pop();
  assert.match(JSON.stringify(entry.retrieved_json??entry.retrieved),/SF-1 domain not approved/);
 }finally{await a.close();}
 const b=await makeApp();
 try{
  b.providers.mock.registerResponder(7,env=>{const o=step7MockResponder(env);o.output.benchmarks=[{metric:'Made up',value:30,url:'https://random-aggregator.test/fill'}];
   return {...o,sources:[{url:'https://random-aggregator.test/fill',page_date:today(),retrieved_at:new Date().toISOString(),figure_or_quote:'30 days'}]};});
  // Live-testing change (DEC-69): a benchmark without an approved source is dropped and logged, not a step failure.
  const id=await start(b);const r2=await drive(b,id);assert.equal(r2.status,'awaiting_human');
  assert.deepEqual(b.store.getCurrentResult(id,7).output.benchmarks,[]);
  const e2=b.store.listLogs(id).filter(l=>l.step===7).pop();
  assert.match(JSON.stringify(e2.retrieved_json??e2.retrieved),/dropped_benchmarks[\s\S]*Made up/);
 }finally{await b.close();}
});
