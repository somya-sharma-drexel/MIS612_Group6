import test from 'node:test';
import assert from 'node:assert/strict';
import { validateInterview,createStep6 } from '../server/steps/step6/index.mjs';
import { validatePlanner,createStep7 } from '../server/steps/step7/index.mjs';
import { computePlanning } from '../server/steps/step7/calc.mjs';
import { validateCritic,createStep8 } from '../server/steps/step8/index.mjs';
import { validateHumanDecision,validateFinalSignoff,affectedStepsAfterHumanChange } from '../server/steps/step9/index.mjs';
import { loadKb } from '../server/kb/loader.mjs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const dir=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../kb');
test('M3 prompt and glossary KB files load, with interview policy explicitly unapproved',()=>{
 const kb=loadKb(dir);for(const id of ['KB-INT-v1','KB-GLOSS-v1','KB-AGT-06-v1','KB-AGT-07-v1','KB-AGT-08-v1']) assert.ok(kb.has(id));
 assert.equal(kb.get('KB-INT-v1').content.approval_status,'PROPOSED_NOT_APPROVED');
});
test('Step 6 validates skill coverage, approved stage mapping and rubric 1..5',()=>{
 const output={stages:[{name:'Panel',duration_min:45,interviewers:['Hiring manager']}],questions:[{skill:'SQL',stage:'Panel',text:'How do you validate a query?',format:'structured'}],rubric:[{skill:'SQL',anchors:{1:'No evidence',2:'Weak',3:'Meets',4:'Strong',5:'Excellent'}}],removed:[]};
 assert.deepEqual(validateInterview(output,['SQL'],{stages:['Panel'],allowed_formats:['structured']}),[]);
 assert.ok(validateInterview(output,['SQL','Python']).some(x=>x.includes('Python')));
 assert.ok(validateInterview(output,['SQL'],{stages:['Screen']}).some(x=>x.includes('unapproved interview stage')));
});
test('Step 7 requires two scenarios for unresolved E1',()=>{
 const o={phases:[{name:'Sourcing',weeks:2,basis_ref:'KB-COST-v1'}],recruiter_hours_basis:{},benchmarks:[],scenarios:[{}]};
 assert.deepEqual(validatePlanner(o,false),[]);assert.ok(validatePlanner(o,true).length);
});
test('C6-C8 deterministic calculations, E7 flag, per-hire multiplier and trace inputs',()=>{
 const r=computePlanning({phases:[{name:'Sourcing',weeks:2,basis_ref:'KB-COST-v1'},{name:'Interviews',weeks:1,basis_ref:'KB-COST-v1'}],hoursAssumptions:[{hours:3,per_hire:true,ref:'KB-COST-v1'},{hours:2,per_hire:false,ref:'KB-COST-v1'}],headcount:2,hourlyRate:50,channelCost:200,otherPerHire:40,planningDate:'2026-11-23',requestedStartDate:'2026-12-01'});
 assert.equal(r.calculated.C6.projected_start,'2026-12-14');assert.equal(r.calculated.C8.value,8);assert.equal(r.calculated.C7.value,640);assert.equal(r.flags[0].code,'E7');assert.deepEqual(r.calculationRecords.map(x=>x.calc_id),['C6','C8','C7']);
});
test('Critic contract enforces target and no phantom approval',()=>{
 assert.deepEqual(validateCritic({verdict:'approve',step:null,issue:null,checks:[{name:'trace',result:'pass',note:'all linked'}]}),[]);
 assert.ok(validateCritic({verdict:'send_back',step:9,issue:'bad',checks:[]}).length);
});
test('Step 9 role routing, reasons, final sign-off, rerun dependencies',()=>{
 const flag={flag_id:'F1',code:'E7'};
 assert.deepEqual(validateHumanDecision({actor:{role:'hiring_manager'},flag,decision:'approve',reason:'Reviewed timeline'}),[]);
 assert.ok(validateHumanDecision({actor:{role:'viewer'},flag,decision:'approve',reason:'Reviewed'}).length);
 assert.ok(validateHumanDecision({actor:{role:'hiring_manager'},flag,decision:'approve',reason:''}).length);
 assert.equal(validateFinalSignoff({actor:{role:'run_owner'},reason:'Reviewed',openFlags:[{...flag,status:'open'}],decisions:[]}), 'OPEN_ESCALATIONS');
 assert.equal(validateFinalSignoff({actor:{role:'run_owner'},reason:'Reviewed',openFlags:[{...flag,status:'cleared'}],decisions:[{escalation_id:'F1',decision:'approve'}]}), null);
 assert.deepEqual(affectedStepsAfterHumanChange('requested_start_date'),[7,8]);
});
test('M3 agent definitions use dedicated KB, and leave Step 9 human only',()=>{
 assert.deepEqual([createStep6(),createStep7(),createStep8()].map(x=>[x.step,x.instructionKb]),[[6,'KB-AGT-06-v1'],[7,'KB-AGT-07-v1'],[8,'KB-AGT-08-v1']]);
});
