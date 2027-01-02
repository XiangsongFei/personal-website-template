import {qualificationMarkers,unresolvedPredicate} from '../recruitment-ai/qualification.mjs';
import {replacementTitle} from './source-mode.mjs';
// Only protect explicit claims in job material. No scoring or candidate analysis.
// This is a contradiction guard, not a proof that the free text is true.
const jobTasks=new Set(['JD_GENERATE','JD_OPTIMIZE','REQUIREMENTS_EXTRACT']);
const norm=text=>text.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();
const alternatives=/(?:任选|二选一|任一|或者|或(?!许))|\b(?:or|one of)\b/iu;
const strength=[
 ['UNSPECIFIED',/未(?:提供|说明|明确|注明|披露)|\b(?:unspecified|not (?:provided|specified|stated|disclosed|mentioned))\b/iu],
 ['PROHIBITED',/严禁|不得|禁止|\b(?:must not|forbidden|prohibited)\b/iu],
 ['NOT_REQUIRED',/无需|无须|不必|非必需|非必备|不(?:要求|强制|需要)|\b(?:not (?:mandatory|required|essential|compulsory|needed)|need not|no [^.!?;]+? (?:required|needed|necessary)|do(?:es)? not (?:require|need))\b/iu],
 ['OPTIONAL',/自愿|可选|可自行选择|\b(?:optional|voluntary|voluntarily)\b/iu],
 ['PREFERRED',/优先|加分|\b(?:preferred|preferable|desirable|a plus|nice to have)\b/iu],
 ['REQUIRED',/必须|需具备|须具备|需掌握|必备|必需|\b(?:mandatory|required|essential|compulsory|must)\b/iu]
];
function force(text){
 const value=qualificationMarkers(norm(text)).replace(/\bno (?:less|fewer) than\b/gu,'at least');
 const tags=strength.filter(([,pattern])=>pattern.test(value)).map(([tag])=>tag);
 // A negated modal is not a second positive condition. Do not silently
 // simplify mixed clauses or double negation into a single condition.
 if(/不得不|不能不|\bnot (?:always|necessarily|usually)\b/iu.test(value))return 'REVIEW';
 if(tags.includes('NOT_REQUIRED')||tags.includes('PROHIBITED')){
  const positive=value.replace(/\bmust not\b|\bnot (?:mandatory|required|essential|compulsory|needed)\b|\bno [^.!?;]+? (?:required|needed|necessary)\b|非必需|非必备/giu,'');
  if(!strength.at(-1)[1].test(positive)){
   const at=tags.indexOf('REQUIRED');
   if(at>=0)tags.splice(at,1);
  }
 }
 return tags.length===1?tags[0]:tags.length?'REVIEW':null;
}
export function alteredTitle(title,text){
 if(!title)return false;
 const first=norm(text.split('\n')[0]).replace(/^(?:job title|title|job|position|role|岗位名称|岗位|职位名称|职位)\s*:\s*/u,'');
 const name=norm(title);
 if(first===name)return false;
 if(!first.startsWith(name))return true;
 // Only a standalone editorial annotation can be ignored. Role levels,
 // location or extra conditions inside parentheses still change the claim.
 const tail=first.slice(name.length);
 return !/^[.,:;。!！?？]/u.test(tail)&&!/^\s*\((?:draft|edited|revised|草稿|已编辑|修订稿)\)$/u.test(tail);
}
export function jobTitle(cmd){
 if(!jobTasks.has(cmd.task))return undefined;
 if(cmd.basis?.draftJob){
  const raw=cmd.brief?.trimStart().match(/^(?:job title|position|role|岗位名称|岗位|职位名称|职位)\s*[:：]\s*([^\n。！？!?;；]+)/iu)?.[1]?.trim();
  if(!raw)return undefined;
  // The prompt splits ". Uppercase" into separate sources. An additional
  // sentence is not part of the title. Do not truncate an abbreviated
  // title to a level or initial: keep the full claim for manual review.
  const first=raw.split(/(?<=\.)\s+(?=[A-Z])/u,1)[0];
  if(first!==raw&&/(?:^|[\s.])(?:[a-z]|sr|jr|dr|asst|assoc|mgr|vp|exec|prof|dept|tech|eng|co|int|intl)\.$/iu.test(first))return raw;
  return first.replace(/\.$/u,'')||raw;
 }
 return cmd.replaceField==='title'?replacementTitle(cmd.brief):cmd.basis?.job?.title;
}
export function changedChoices(task,original,text){
 if(!jobTasks.has(task))return false;
 const clauses=value=>value.split(/[。；;!?！？\n]|\.(?:\s+|$)/u).map(norm).filter(x=>alternatives.test(x));
 return clauses(original).length!==clauses(text).length;
}
// If a single side is labelled REQUIRED, its own atom must remain inside
// a choice containing a distinct sibling from the same source.
function grouped(output,index){
 const {nodes,facts}=output;
 const atoms=new Set();
 for(const [i,node]of nodes.entries())if(node.op==='ATOM'&&node.args[0]===index)atoms.add(i);
 if(!atoms.size)return false;
 for(const atom of atoms){
  const routes=[atom],seen=new Set();
  while(routes.length){
   const i=routes.pop();
   if(seen.has(i))continue;
   seen.add(i);
   if(output.roots.includes(i))return false;
   for(const [at,op]of nodes.entries()){
    if(op.op==='ATOM'||!op.args.includes(i))continue;
    const choice=op.op==='OR'||(op.op==='AT_LEAST_N'&&op.n===1);
    if(choice&&op.args.some(j=>{
     const other=nodes[j];
     return j!==i&&other?.op==='ATOM'&&other.args[0]!==index&&
       facts[other.args[0]]?.source===facts[index].source&&facts[other.args[0]].span!==facts[index].span;
    }))continue;
    routes.push(at);
   }
  }
 }
 return true;
}
export function contradictsJob(ctx,output,title){
 if(!jobTasks.has(ctx.task))return false;
 const rows=new Map(ctx.source.map(s=>[s.id,s.text]));
 if(title&&(!output.draft[0].sources.includes(ctx.source[0].id)||alteredTitle(title,output.draft[0].text)))return true;
 for(const [i,fact] of output.facts.entries()){
  if(fact.field==='TITLE'&&fact.kind!=='BACKGROUND')return true;
  const quote=rows.get(fact.source);
  if(fact.kind==='REQUIRED'&&alternatives.test(quote)&&!alternatives.test(fact.span)&&
     !/\band\b|并且|同时|及|且|和/iu.test(quote)&&!grouped(output,i))return true;
  if(unresolvedPredicate(quote)&&['REQUIRED','PREFERRED','OPTIONAL','NOT_REQUIRED','PROHIBITED'].includes(fact.kind))return true;
  const kind=force(quote);
  if(kind&&kind!=='REVIEW'&&strength.some(([type])=>type===fact.kind)&&kind!==fact.kind)return true;
  if(fact.field==='DUTY'&&['REQUIRED','PREFERRED'].includes(fact.kind))return true;
 }
 for(const line of output.draft){
  const evidence=line.sources.map(k=>rows.get(k)).join(' ');
  // An uncertain source can be quoted for review, but must not be
  // silently asserted or replaced by a new unconditional obligation.
  if((line.sources.some(k=>unresolvedPredicate(rows.get(k)))||unresolvedPredicate(line.text))&&norm(evidence)!==norm(line.text))return true;
  const prior=force(evidence),next=force(line.text);
  if(next&&next!=='REVIEW'&&prior!=='REVIEW'&&prior!==next)return true;
  if(prior&&prior!=='REVIEW'&&!next&&line.sources.length===1)return true;
  if(alternatives.test(evidence)!==alternatives.test(line.text)&&line.sources.length===1)return true;
 }
 return false;
}
