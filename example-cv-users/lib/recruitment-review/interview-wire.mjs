import {schema,operators,common,styles,tasks} from '../recruitment-prompts/instructions.mjs'

const task='INTERVIEW_QUESTIONS'
export const edition='interview-compact-v1'
export const compact=(ctx,rate)=>ctx.task===task&&rate.maxOutput<=1280

// All atoms have a fixed representation. Only the model's actual composite
// nodes and root choices travel on the wire. Never infer a new fact or root.
export function compactInterview(ctx){
 const form=structuredClone(schema)
 form.properties.task.enum=[task]
 form.properties.nodes.items.properties.op.enum=operators.filter(x=>x!=='ATOM')
 form.properties.draft.minItems=1
 form.properties.draft.maxItems=2
 const instructions=[common,styles[ctx.language],tasks[task][1],
  'INTERVIEW ONLY. Ask one short open question, or two at most. One question per draft line. Use the requested language and cite the exact source IDs for each. Include a job source among the questions. Use one OR node for an explicit required choice, referencing each alternative from that source. Do not assert a candidate has an ability. No answers, summaries or preamble.',
  'Echo contract, task and revision. Use short verbatim fact spans covering ALL sources, not just the questions. Keep required criteria, exceptions, negations and alternatives. Keep conflicts. Use short review flags only if necessary.',
  'Zero-based indexes: each facts[i] already defines ATOM node i. DO NOT output ATOMs. nodes contains only composite operations in child-first order. The first composite index is facts.length. Explicitly list all top-level node indexes in roots. Every fact must be reachable. For independent facts nodes is empty. Only AT_LEAST_N sets n; otherwise n=0.'
 ].join('\n')
 return {instructions,schema:form}
}
function valid(ok){if(!ok)throw Error('FORMAT')}
// Remove just the negated modal when testing for a separate obligation.
// Do not rewrite source text, spans or indexes. In particular "must not"
// prohibits an action and is not a waiver.
const waiver=/\b(?:not|isn['’]t|aren['’]t)\s+(?:(?:a|an|the)\s+)?(?:required|mandatory|essential)\b|\bno\s+(?!(?:more|less|fewer|greater)\s+than\b)[^,;.!?]+?\s+required\b|(?:不是|并非|(?<!除)非)\s*(?:必须|必备|必需|强制性?)(?:掌握|具备)?|(?:不要求|无需|无须|不必|不需要)\s*(?:必须|必备|需掌握|须具备|掌握|具备)?/giu
const withoutWaiver=s=>s.replace(waiver,' ')
// Require predicate evidence in the source, not just an adjective inside a
// noun phrase. These checks do not trust the model's field/category choice.
const predicate=/\b(?:is|are|be|remains?|considered|deemed)\s+(?:strictly\s+)?(?:required|mandatory|essential)\b/iu
const qualifier=/\b(?:required|mandatory|essential)\b(?=\s*(?:$|[.!?,;:。！？；，：)]|(?:for|to|when|before|prior to|at|in|or|and|but|skills?|qualifications?|requirements?|experience|knowledge|proficiency|certifications?|licen[cs]es?|degrees?)\b))/iu
function obligation(text){
 const positive=withoutWaiver(text).replace(/\bmust\s+not\b/giu,' ')
 return predicate.test(positive)||qualifier.test(positive)||
  /必须|必备|必需|(?:需要?|须)(?:掌握|具备)|\bmust\b/iu.test(positive)
}
const marked=s=>withoutWaiver(s)!==s||obligation(s)
// A purpose following an already cited qualification does not create a
// choice of skills. Keep the whole predicate if it introduces the skills
// ("required to know X or Y") or another explicit obligation follows.
function choiceScope(clause,local){
 const use=/\b(?:for|to)\s+|用于|以便/giu
 for(const match of clause.matchAll(use)){
  const prefix=clause.slice(0,match.index)
  if(!obligation(prefix))continue
  if(obligation(clause.slice(match.index)))continue
  // A whole-sentence citation alone does not put a skill before an
  // infinitive (e.g. applicants are required to know X or Y).
  const purposeOnly=!/^to\s/iu.test(match[0])
  const cited=local.some(f=>f.kind==='REQUIRED'&&
   (prefix.includes(f.span)||(purposeOnly&&f.span.startsWith(prefix.trim()))))
  if(cited)return prefix
 }
 return clause
}
function validateStrength(text,facts,choices){
 const scoped=withoutWaiver(text)!==text
 const parts=scoped?text.split(/[,，;；]|\b(?:but|whereas|while|however)\b|但是?|而且|同时/iu):[text]
 let previous
 for(const part of parts){
  // Keep skill lists intact. Split "and" only between independent predicates.
  const clauses=part.split(/\s+and\s+|并且|且/iu)
  const split=clauses.length>1&&clauses.every(marked)
  for(const clause of split?clauses:[part]){
   const rest=withoutWaiver(clause)
   const required=obligation(clause)
   const waived=rest!==clause
   if(!clause.trim())continue
   // "Preferred, not required" qualifies the preceding subject. Never
   // transfer a strength if another subject follows the conjunction.
   const before=previous
   previous=clause
   if(!required&&!waived)continue
   if(waived&&before&&/^[\s.!。]*$/u.test(rest)){
    const soft=/\boptional\b|可选/iu.test(before)?'OPTIONAL':
     /\b(?:preferred|desirable)\b|优先|加分/iu.test(before)?'PREFERRED':null
    if(soft){
     valid(facts.some(f=>before.includes(f.span)&&f.kind===soft))
     continue
    }
   }
   const local=facts.filter(f=>clause.includes(f.span))
   if(waived){
    valid(local.some(f=>f.kind==='NOT_REQUIRED'))
    if(!required)valid(!local.some(f=>f.kind==='REQUIRED'))
   }
   if(!required)continue
   valid(local.some(f=>f.kind==='REQUIRED'))
   const criterion=choiceScope(clause,local)
   const positive=withoutWaiver(criterion)
   if(/\bor\b|或者|或(?!许)/iu.test(positive)&&!/(?:at least|至少)/iu.test(positive))
    valid(choices.some(group=>group.every(f=>local.includes(f)&&criterion.includes(f.span))))
  }
 }
}
export function decode(text,ctx,rate){
 const data=JSON.parse(text)
 if(!compact(ctx,rate))return data
 valid(data?.task===task&&data.contract===ctx.contract&&data.revision===ctx.revision)
 valid(Array.isArray(data.facts)&&Array.isArray(data.nodes)&&data.facts.length+data.nodes.length<=256)
 valid(data.nodes.every(n=>n?.op!=='ATOM'))
 valid(Array.isArray(data.draft)&&data.draft.length>=1&&data.draft.length<=2)
 for(const line of data.draft){
  valid(typeof line?.text==='string'&&/^[^?？\r\n]+[?？]$/u.test(line.text.trim())&&
   Array.isArray(line.sources)&&line.sources.length&&line.sources.every(id=>ctx.source.some(s=>s.id===id)))
 }
 valid(data.draft.some(line=>line.sources.some(id=>ctx.source.some(s=>s.scope==='job'&&s.id===id))))
 // Trace the referenced source of each child without accepting an unlinked
 // alternative or borrowing a preferred condition from a different sentence.
 const leaves=data.facts.map(f=>[f])
 const choices=[]
 for(const node of data.nodes){
  valid(Array.isArray(node.args)&&node.args.length<=256)
  valid(node.args.every(i=>Number.isSafeInteger(i)&&i>=0&&i<leaves.length))
  const group=[...new Set(node.args.flatMap(i=>leaves[i]))]
  if(node.op==='OR'&&new Set(node.args).size>=2&&group.length>=2)choices.push(group)
  leaves.push(group)
 }
 for(const source of ctx.source){
  const facts=data.facts.filter(f=>f?.source===source.id)
  valid(facts.length>0&&facts.every(f=>typeof f.span==='string'&&f.span.trim()&&source.text.includes(f.span)))
  if(source.scope==='job')validateStrength(source.text,facts,choices)
 }
 const atoms=data.facts.map((_,i)=>({op:'ATOM',args:[i],n:0}))
 // The original strict contract, all-source coverage, logic checks and
 // manual adoption checks still run after this lossless representation change.
 return {...data,nodes:[...atoms,...data.nodes]}
}
