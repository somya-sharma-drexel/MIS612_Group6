// EXPLICIT MOCK-ONLY fixture for deterministic offline tests. Never label outputs as live AI or verified evidence.
export function step6MockResponder(env){
 const skills=[...new Set(env.inputs.skills??[])];
 const stages=[{name:'Recruiter screen',duration_min:{value:30,ref:'KB-INT-v1'},interviewers:['Recruiter']},{name:'Structured interview',duration_min:{value:60,ref:'KB-INT-v1'},interviewers:['Hiring manager','Role specialist']}];
 return {output:{stages,questions:skills.map(skill=>({skill,stage:'Structured interview',text:`Describe an example of how you applied ${skill} to a work-related problem. What did you do and how did you assess the result?`,format:'structured'})),rubric:skills.map(skill=>({skill,anchors:{1:'No relevant evidence',2:'Limited demonstration',3:'Meets the skill criterion',4:'Strong evidence and clear reasoning',5:'Exceptionally thorough, job-relevant evidence'}})),removed:[]}};
}
