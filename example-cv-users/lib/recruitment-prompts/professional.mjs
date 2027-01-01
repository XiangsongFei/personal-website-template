// New synthetic batches opt in explicitly. Replaying prior prompts must not
// change their input fingerprints, source numbering or signing context.
import {request} from './instructions.mjs';
const goals={
 JD_GENERATE:'Write a compact job description. Title first. Separate work, mandatory requirements and stated advantages. Skip empty sections.',
 JD_OPTIMIZE:'Edit for clarity without changing obligations, alternatives, schedule or negations. Remove repeated claims, not source records.',
 REQUIREMENTS_EXTRACT:'Keep each qualification tied to its own sentence. Preserve AND, OR, minimum counts and conditional branches. In the summary include the job title and retain grouped conditions.',
 AUTHORIZED_PROFILE_SUMMARY:'Summarise only documented professional work. Never infer seniority, expertise, identity, authorship or ownership. Avoid repetition.',
 INTERVIEW_QUESTIONS:'Draft open questions anchored in the role or authorised facts. Ask about contribution instead of presuming a decision or achievement.',
 INVITATION_DRAFT:'One short neutral invitation draft. Mention the supplied role, one supported fact and one optional next step. Do not send, promise or evaluate.'
};
export function professionalRequest(task,language,revision,rows){
 if(!Object.hasOwn(goals,task))throw Error('TASK');
 const ctx=request(task,language,revision,rows);
 const spec=[
  'Use TITLE/BACKGROUND for a stated job title, never UNSPECIFIED. Preserve its exact wording in the first job draft line. Leave unknowns unknown. NOT_REQUIRED is explicit absence of obligation, OPTIONAL is not PREFERRED. Negative categories already carry negation: never wrap them in another NOT. Use NOT only for an explicitly negated positive group. Preserve exact quotes, digits, scope and provenance. No candidate evaluation, sensitive inferences, contact details, new facts, automatic actions or decisions.',
  goals[task]
 ].join('\n');
 return Object.freeze({...ctx,instructions:ctx.instructions+'\n'+spec,prompt:'p1856/1',taskVersion:'2.0.0'});
}

// Separate opt-in template. Do not alter prior request fingerprints.
export function referenceRequest(task,language,revision,rows){
 const ctx=professionalRequest(task,language,revision,rows);
 const advice={
  AUTHORIZED_PROFILE_SUMMARY:'Use EXPERIENCE/BACKGROUND for a completed activity in a profile. Do not recast it as a job duty. Keep named tools as tools.',
  INVITATION_DRAFT:'If a relevant authorised project fact is available, cite that specific fact in one clause. If none, stay general. Never infer qualifications or make an offer.'
 };
 const extra=advice[task];
 if(!extra)return ctx;
 return Object.freeze({...ctx,instructions:ctx.instructions+'\n'+extra,prompt:'p1856/2',taskVersion:'2.1.0'});
}

// A distinct contract tag prevents replay of an earlier generation as a new one.
const trialGoals=Object.freeze({
 JD_GENERATE:['3.0.1','Give the role exactly. Separate actual work from applicant criteria. Do not infer perks.'],
 JD_OPTIMIZE:['3.1.2','Keep conditional benefits with their restrictions and qualifiers. Do not add a benefit, amend the amount, convert currencies or infer free lodging. Improve readability only. Preserve role, currency, pay basis, frequency and exceptions.'],
 REQUIREMENTS_EXTRACT:['3.2.2','A mandatory choice is not a list of mandatory skills. Preserve exceptions, double negatives and a separate root for each independent clause. Keep duties out of skills. Bind each condition to one subject. Keep a minimum on its own alternatives, not on neighbouring sentences.'],
 AUTHORIZED_PROFILE_SUMMARY:['3.3.1','Only report supplied work and study. Never upgrade participation to leadership. Attribute each clause.'],
 INTERVIEW_QUESTIONS:['3.4.1','Ask separate questions anchored to job or disclosed project sources. Never assume achievements.'],
 INVITATION_DRAFT:['3.5.2','Preserve a supplied title exactly. Do not treat unspecified benefits as offered or denied. Return a short editable invitation. No offer, invented benefits, contact details or sending action.']
})
export function trialRequest(task,language,revision,rows){
 const base=referenceRequest(task,language,revision,rows)
 const [taskVersion,extra]=trialGoals[task]
 return Object.freeze({...base,taskVersion,prompt:'trial/'+taskVersion,
  instructions:[base.instructions,extra,
   'Prefer exact clauses for sensitive claims. Do not paraphrase amounts, time periods or currencies. Absence of a statement is not a waiver. Distinguish an optional fact from a preference. Flag conflicts for manual confirmation.'].join('\n')})
}
