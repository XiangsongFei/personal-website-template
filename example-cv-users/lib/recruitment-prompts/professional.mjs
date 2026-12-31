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
