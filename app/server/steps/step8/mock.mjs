// EXPLICIT MOCK-ONLY fixture for deterministic offline tests. Never label outputs as live AI or verified evidence.
export function step8MockResponder(env){
 const steps=env.inputs.accepted_steps??{};
 const good=[1,2,3,4,5,6,7].every(k=>steps[k]);
 return {output:{verdict:good?'approve':'send_back',step:good?null:7,issue:good?null:'A required prior result is missing',checks:[{name:'Prior accepted outputs present',result:good?'pass':'fail',note:good?'All required steps were supplied':'Missing earlier output'},{name:'Open escalation preservation',result:'pass',note:'Escalations remain in shared flag register; human review is still required'}]}};
}
