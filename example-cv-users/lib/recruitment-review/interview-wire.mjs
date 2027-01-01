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
 const origins=data.facts.map(f=>f?.source)
 const choices=new Set()
 for(const node of data.nodes){
  valid(Array.isArray(node.args)&&node.args.length<=256)
  const source=origins[node.args[0]]
  const same=source&&node.args.every(i=>Number.isSafeInteger(i)&&origins[i]===source)
  if(node.op==='OR'&&same&&new Set(node.args).size>=2)choices.add(source)
  origins.push(same?source:null)
 }
 for(const source of ctx.source){
  const facts=data.facts.filter(f=>f?.source===source.id)
  valid(facts.length>0&&facts.every(f=>typeof f.span==='string'&&f.span.trim()&&source.text.includes(f.span)))
  if(source.scope!=='job')continue
  const positive=source.text.replace(/\b(?:must not|not (?:required|mandatory|essential)|no [^,;]+? required)\b|不要求|非必需|无需/giu,'')
  if(/必须|必备|需掌握|须具备|\b(?:required|mandatory|must|essential)\b/iu.test(positive))
  {
   valid(facts.some(f=>f.kind==='REQUIRED'))
   if(/\bor\b|或者|或(?!许)/iu.test(positive)&&!/(?:at least|至少)/iu.test(positive))
    valid(choices.has(source.id))
  }
 }
 const atoms=data.facts.map((_,i)=>({op:'ATOM',args:[i],n:0}))
 // The original strict contract, all-source coverage, logic checks and
 // manual adoption checks still run after this lossless representation change.
 return {...data,nodes:[...atoms,...data.nodes]}
}
