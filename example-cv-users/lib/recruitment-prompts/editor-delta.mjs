// Additive diagnostics for already validated drafts. This does not grant approval.
// Both source snapshots and the canonical reference must come from the editor.
import {isDeepStrictEqual as equal} from 'node:util'
const key=x=>JSON.stringify(x)
const text=x=>x.normalize('NFC').trim()
function graph(result,labels){
 const used=new Set(),seen=new Set()
 if(!Array.isArray(result.nodes)||!result.nodes.length||result.nodes.length>256)throw Error('GRAPH')
 function visit(i,parent){
  if(!Number.isSafeInteger(i)||i<0||i>=parent||seen.has(i))throw Error('GRAPH')
  const {op,args,n}=result.nodes[i];seen.add(i)
  if(!Array.isArray(args))throw Error('GRAPH')
  if(op==='ATOM'){
   const x=args[0]
   if(n!==0||args.length!==1||!Number.isInteger(x)||!labels[x]||used.has(x))throw Error('ATOM')
   used.add(x);return [op,labels[x]]
  }
  if(!['AND','OR','CONDITIONAL','AT_LEAST_N','NOT'].includes(op))throw Error('OP')
  if(op==='NOT'?args.length!==1:op==='CONDITIONAL'?args.length!==2:args.length<2)throw Error('ARITY')
  if(op==='AT_LEAST_N'?(!Number.isSafeInteger(n)||n<1||n>args.length):n!==0)throw Error('THRESHOLD')
  const sub=args.map(j=>visit(j,i))
  // Do not flatten nested groups, invert conditions or cancel negations.
  if(['AND','OR','AT_LEAST_N'].includes(op))sub.sort((a,b)=>key(a)<key(b)?-1:key(a)>key(b)?1:0)
  return [op,n,sub]
 }
 const roots=result.roots.map(i=>key(visit(i,result.nodes.length))).sort()
 if(used.size!==labels.length||seen.size!==result.nodes.length)throw Error('INCOMPLETE')
 return roots
}
const phrase=s=>text(s).replace(/熟练运用/g,'熟练使用').replace(/\bis mandatory\b/gi,'is required').replace(/\bis a plus\b/gi,'is preferred').replace(/[。.]$/u,'')
export function reviewDelta(base,current,result,strict){
 const alerts=new Set(),notes=new Set()
 const done=()=>({strict:[...strict],alerts:[...alerts],notes:[...notes],autoApply:false,adopted:false})
 if(!base||!current||!result||!base.revision||!base.task||
    ['revision','task','org','job','consent'].some(k=>base[k]!==current[k])||
    base.task!==result.task||base.revision!==result.revision||!equal(base.source,current.source)){
  alerts.add('STALE_OR_SOURCE_CHANGED');return done()
 }
 const sources=new Map(base.source.map(s=>[s.id,s.text]))
 if(sources.size!==base.source.length||base.source.some(s=>s.scope==='profile'&&(!current.consent||s.authorized!==true))){
  alerts.add('SOURCE_OR_CONSENT');return done()
 }
 try{
  function facts(g){
   return g.facts.map(f=>{
    const original=sources.get(f.source),quote=f.span
    if(!quote||!original?.includes(quote))throw Error('QUOTE')
    if(original.indexOf(quote)!==original.lastIndexOf(quote))alerts.add('POSITION_UNCLEAR')
    if(f.field==='TITLE'&&f.kind==='UNSPECIFIED')alerts.add('TITLE_UNSPECIFIED')
    return key([f.source,quote,f.field,f.kind])
   })
  }
  const expected=facts(base),observed=facts(result)
  if(new Set(expected).size!==expected.length||new Set(observed).size!==observed.length)alerts.add('DUPLICATE')
  if(!equal([...expected].sort(),[...observed].sort()))alerts.add('FACT_OR_STRENGTH_CHANGED')
  else if(!equal(graph(base,expected),graph(result,observed)))alerts.add('LOGIC_CHANGED')
  else notes.add('SAME_FACT_GRAPH')
  if(base.conflicts?.length||result.conflicts?.length)alerts.add('CONFLICT_REVIEW')
  for(const n of result.nodes)if(n.op==='NOT'){
   const a=result.nodes[n.args[0]]
   if(a?.op==='ATOM'&&['NOT_REQUIRED','PROHIBITED'].includes(result.facts[a.args[0]].kind))alerts.add('NEGATION_SCOPE')
  }
  if(base.task==='AUTHORIZED_PROFILE_SUMMARY'&&result.facts.some(f=>
    base.source.some(s=>s.id===f.source&&s.scope==='profile')&&
    (f.kind==='RESPONSIBILITY'||f.field==='DUTY')))alerts.add('CHECK_PROFILE_ACTION');
  if(base.task==='INVITATION_DRAFT'&&base.source.some(s=>s.scope==='profile')&&
    !result.draft.some(line=>line.sources?.some(id=>base.source.some(s=>s.id===id&&s.scope==='profile'))))
    alerts.add('CHECK_PERSONALIZATION');
  const lines=result.draft
  if(!Array.isArray(lines)||!lines.length)throw Error('EMPTY')
  const seenSources=new Set()
  for(const line of lines){
   if(!line.sources?.length||!line.sources.every(id=>sources.has(id)))throw Error('CITATION')
   for(const id of line.sources)seenSources.add(id)
   const raw=line.sources.map(s=>sources.get(s)).join(' ')
   const digits=s=>s.match(/[0-9]+(?:[.,][0-9]+)?%?/g)??[]
   if(!equal(digits(raw),digits(line.text)))alerts.add('NUMBER_REVIEW')
   if(raw!==line.text){
    if(phrase(raw)===phrase(line.text))notes.add('WORDING_VARIANT')
    else alerts.add('CHECK_TEXT_WITH_SOURCE')
   }
  }
  for(const f of base.facts){
   if(!seenSources.has(f.source))alerts.add('CHECK_MISSING_SOURCE')
   if(f.field==='TITLE'&&!lines.some(x=>x.sources.includes(f.source)&&x.text.includes(f.span)))alerts.add('CHECK_TITLE')
  }
 }catch(error){alerts.add('UNVERIFIED_'+(error instanceof TypeError?'FORMAT':error.message))}
 return done()
}
