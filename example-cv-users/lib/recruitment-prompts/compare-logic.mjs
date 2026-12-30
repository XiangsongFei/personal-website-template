// Diagnostic only. Call AFTER validation against independently confirmed source facts.
// Never modifies verdict, grants permission, approves prose or triggers adoption.
import {isDeepStrictEqual as equal} from 'node:util'
const arity=new Set(['AND','OR','AT_LEAST_N','CONDITIONAL','NOT'])
function forest(g){
 const seen=new Set(), used=new Set()
 if(!g.nodes.length||g.nodes.length>256||!g.facts.length) return null
 function visit(i,parent){
  if(!Number.isInteger(i)||i<0||i>=parent||seen.has(i)) throw Error('not a tree')
  seen.add(i)
  const {op,args,n}=g.nodes[i]
  if(!Array.isArray(args)) throw Error('invalid')
  if(op==='ATOM'){
   const [a]=args
   if(n!==0||args.length!==1||!Number.isInteger(a)||a<0||a>=g.facts.length||used.has(a)) throw Error('invalid atom')
   used.add(a);return [op,a]
  }
  if(!arity.has(op)||(op==='NOT'?args.length!==1:op==='CONDITIONAL'?args.length!==2:args.length<2))throw Error('arity')
  if(op==='AT_LEAST_N'?(!Number.isInteger(n)||n<1||n>args.length):n!==0)throw Error('threshold')
  return [op,n,args.map(a=>visit(a,i))]
 }
 const tree=g.roots.map(i=>visit(i,g.nodes.length))
 return seen.size===g.nodes.length&&used.size===g.facts.length?tree:null
}
export function numberingOnly(basis,result){
 const hold={status:'REVIEW_REQUIRED',autoApply:false}
 if(!basis||!result||!basis.task||!basis.revision||basis.task!==result.task||basis.revision!==result.revision||
    !equal(basis.facts,result.facts)||basis.conflicts?.length!==0||result.conflicts?.length!==0) return hold
 try{
  const ref=forest(basis),out=forest(result)
  return ref&&out&&equal(ref,out)?{status:'SAME_TREE_CHECK_WORDING',autoApply:false}:hold
 }catch(error){return {...hold,reason:error.message}}
}
// Extra explanation for a human reviewer, not equivalence of the presentation order.
export function rootChange(basis,result){
 const hold={status:'REVIEW_REQUIRED',autoApply:false}
 const comparison=numberingOnly(basis,result)
 if(comparison.status!=='REVIEW_REQUIRED'||comparison.reason)return comparison
 try {
  if(!basis.task||!basis.revision||basis.task!==result.task||basis.revision!==result.revision||!equal(basis.facts,result.facts)||basis.conflicts?.length!==0||result.conflicts?.length!==0)return hold
  const x=forest(basis),y=forest(result)
  const keys=t=>t.map(v=>JSON.stringify(v)).sort()
  return x&&y&&!equal(x,y)&&equal(keys(x),keys(y))?{status:'CHECK_ROOT_ORDER_AND_WORDING',autoApply:false}:hold
 }catch(error){return {...hold,reason:error.message}}
}

// Explain a syntactic difference without signing off the answer. Normalise
// only a repeated explicit modifier from the original clause, never a skill.
export function editorialReview(basis,result,verdict){
 const strict=[...verdict.issues];
 const out={strict,attention:[...strict],observations:[],autoApply:false,adopted:false};
 if(!basis||!result||!Array.isArray(result.facts)||!Array.isArray(result.draft)||
    strict.some(v=>['FORMAT','UNVERIFIED_BASELINE','CONTEXT','SOURCE','DRAFT_SOURCE','ATOM','ROOT','INCOMPLETE_TREE'].includes(v)))return out;
 const sameFacts=basis.facts.length===result.facts.length&&basis.facts.every((fact,i)=>{
  const f=result.facts[i],text=basis.source.find(x=>x.id===fact.source)?.text;
  if(f.source!==fact.source||f.kind!==fact.kind||f.field!==fact.field||!text?.includes(f.span)||!text.includes(fact.span))return false;
  if(f.span===fact.span)return true;
  const suffixes={OPTIONAL:['可选','optional'],PREFERRED:['优先','preferred'],NOT_REQUIRED:['不要求','not required']};
  return suffixes[f.kind]?.some(s=>f.span===fact.span+' '+s||f.span===fact.span+s)===true;
 });
 if(sameFacts){
  const topology=rootChange(basis,{...result,facts:basis.facts});
  if(topology.status!=='REVIEW_REQUIRED'&&strict.includes('LOGIC')){
   out.observations.push(topology.status);
   out.attention=out.attention.filter(x=>x!=='LOGIC');
  }
  if(strict.includes('FACT')){
   out.observations.push('EXPLICIT_MODIFIER_IN_QUOTE');
   out.attention=out.attention.filter(x=>x!=='FACT');
  }
 }
 for(const t of basis.facts.filter(f=>f.field==='TITLE')){
  if(!result.draft.some(d=>d.sources.includes(t.source)&&d.text.includes(t.span)))out.attention.push('TITLE_MISSING');
 }
 if(out.attention.includes('WORDING_OR_FACT')&&sameFacts){
  out.observations.push('COMPARE_PARAPHRASE_TO_SOURCE');
 }
 return out;
}
