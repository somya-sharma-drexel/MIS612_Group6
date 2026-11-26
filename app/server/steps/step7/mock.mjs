// EXPLICIT MOCK-ONLY fixture for deterministic offline tests. Never label outputs as live AI or verified evidence.
export function step7MockResponder(env){
 const p=env.inputs.cost_assumptions.planning;
 const phases=(p?.phase_weeks??[]).map(x=>({name:x.name,weeks:{value:x.weeks,ref:'KB-COST-v2'},basis_ref:'KB-COST-v2'}));
 return {output:{phases,recruiter_hours_basis:{source:'KB-COST-v2',notes:'Illustrative, unapproved team planning assumptions'},benchmarks:[],scenarios:env.inputs.requires_two_scenarios?[{name:'Budget maintained',note:'Proceed with existing budget and flag compensation risk'},{name:'Budget reconsidered',note:'Request compensation reviewer decision before changing approved range'}]:[{name:'Standard plan',note:'Based on versioned planning assumptions'}]}};
}
