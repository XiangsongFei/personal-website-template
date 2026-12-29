import {project} from './projection.mjs';
import {schema} from './instructions.mjs';

// Keep every source interval. The experimental extra lexical filter is off.
export function separate(text,rows){
 if(!Array.isArray(rows)||rows.some(r=>!r||!Number.isInteger(r.start)||!Number.isInteger(r.end)||r.start<0||r.end<=r.start||r.end>text.length))throw Error('SOURCE_RANGE');
 const out=project(text,rows,false);
 for(const row of [...out.skills]){
  if(row.ambiguous||row.conflict?.length||row.excluded||row.negated){
   out.skills.splice(out.skills.indexOf(row),1);out.review.push(row);
  }
 }
 return out;
}
function valid(x,s){
 if(s.enum&&!s.enum.includes(x))return false;
 if(s.type==='integer')return Number.isSafeInteger(x)&&x>=0;
 if(s.type==='string')return typeof x==='string'&&!!x.trim()&&x.length<=12000;
 if(s.type==='array')return Array.isArray(x)&&x.length<=256&&x.every(y=>valid(y,s.items));
 return x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===s.required.length&&s.required.every(k=>Object.hasOwn(x,k)&&valid(x[k],s.properties[k]));
}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const numbers=t=>t.normalize('NFKC').match(/\d+(?:[.,]\d+)?%?/g)??[];
const norm=t=>t.normalize('NFKC').toLowerCase()
 .replace(/必须|必需|须要|需要掌握/gu,'必须').replace(/熟练使用|熟练运用/gu,'熟练使用')
 .replace(/\bis (?:essential|required|mandatory)\b/g,'required').replace(/\bis a plus\b/g,'preferred')
 .trim().replace(/[。.]$/u,'').replace(/\s*([,;:。])\s*/gu,'$1').replace(/\s+/gu,' ')
;
// Lexical comparison is only a hint. check() also enforces the trusted modality.
const lexical=t=>norm(t).replace(/^([a-z]+) is not needed$/u,'no $1');
export function compareText(original,proposed){
 if(typeof proposed!=='string'||!proposed.trim())return ['EMPTY'];
 const issues=[];
 if(!same(numbers(original),numbers(proposed)))issues.push('NUMBERS');
 if(lexical(original)!==lexical(proposed))issues.push('WORDING_OR_FACT');
 return issues;
}
// Baseline is supplied by the trusted editor, never copied from model output.
// Semantic equivalence outside the small normalized set needs a reviewer.
export function check(context,proposal,baseline){
 const issues=new Set(),sources=new Map(context.source.map(r=>[r.id,r.text]));
 const finish=()=>({accepted:false,autoApply:false,issues:[...issues],state:issues.size?'HOLD':'HUMAN_REVIEW',original:context.source});
 if(!valid(proposal,schema)||!proposal.draft.length||!proposal.facts.length){issues.add('FORMAT');return finish();}
 for(const key of ['contract','task','revision'])if(context[key]!==proposal[key])issues.add('CONTEXT');
 const {facts,nodes,roots,draft,conflicts}=proposal;
 const covered=new Set(),used=new Set();
 for(const fact of facts){
  if(!sources.get(fact.source)?.includes(fact.span))issues.add('SOURCE');
  if(['PAY','DUTY','BACKGROUND'].includes(fact.field)&&['REQUIRED','PREFERRED'].includes(fact.kind))issues.add('CATEGORY');
  covered.add(fact.source);
 }
 if([...sources.keys()].some(id=>!covered.has(id)))issues.add('COVERAGE');
 for(const [i,node] of nodes.entries()){
  const {op,args,n}=node;
  if(op==='ATOM'){
   if(args.length!==1||n!==0||!facts[args[0]])issues.add('ATOM');
   used.add(args[0]);continue;
  }
  if(args.some(j=>j>=i)||new Set(args).size!==args.length||
     (op==='NOT'?args.length!==1:op==='CONDITIONAL'?args.length!==2:args.length<2)||
     (op==='AT_LEAST_N'?n<1||n>args.length:n!==0))issues.add('LOGIC');
 }
 const reached=new Set();
 function visit(i){
  if(!nodes[i]){issues.add('ROOT');return;}
  if(reached.has(i))return;
  reached.add(i);
  if(nodes[i].op!=='ATOM')for(const child of nodes[i].args)visit(child);
 }
 roots.forEach(visit);
 if(reached.size!==nodes.length||used.size!==facts.length)issues.add('INCOMPLETE_TREE');
 for(const c of conflicts)if(new Set(c.sources).size<2||c.sources.some(id=>!sources.has(id)))issues.add('CONFLICT_SOURCE');
 if(conflicts.length||facts.some(f=>f.kind==='AMBIGUOUS'))issues.add('CONFIRM');
 if(!baseline||baseline.revision!==context.revision||baseline.task!==context.task||!same(baseline.source,context.source))issues.add('UNVERIFIED_BASELINE');
 else{
  const ref=baseline.facts;
  if(!Array.isArray(ref)||ref.length!==facts.length)issues.add('MISSING_OR_EXTRA');
  for(const [i,f] of facts.entries()){
   const b=ref?.[i];
   if(!b||f.source!==b.source||f.span!==b.span||f.field!==b.field)issues.add('FACT');
   if(f.kind!==b?.kind)issues.add('STRENGTH_OR_NEGATION');
  }
  if(!same(nodes,baseline.nodes)||!same(roots,baseline.roots))issues.add('LOGIC');
  if(!same(conflicts.map(c=>c.sources),baseline.conflicts))issues.add('CONFLICT');
 }
 const included=new Set();
 for(const row of draft){
  if(!row.sources.length||row.sources.some(id=>!sources.has(id))){issues.add('DRAFT_SOURCE');continue;}
  const source=row.sources.map(id=>sources.get(id)).join(' ');
  if(norm(source)!==norm(row.text)&&lexical(source)===lexical(row.text)){
   const trusted=baseline?.revision===context.revision&&baseline.task===context.task&&
     same(baseline.source,context.source)&&Array.isArray(baseline.facts);
   const scoped=trusted?baseline.facts.filter(f=>row.sources.includes(f.source)):[];
   if(row.sources.length!==1||scoped.length!==1||scoped[0].kind!=='NOT_REQUIRED')issues.add('STRENGTH_OR_NEGATION');
  }
  for(const issue of compareText(source,row.text))issues.add(issue);
  for(const id of row.sources)included.add(id);
 }
 if(facts.some(f=>f.kind==='REQUIRED'&&!included.has(f.source)))issues.add('MISSING_REQUIRED');
 // A full JD or extraction must retain explicit constraints, including exclusions.
 if(['JD_GENERATE','JD_OPTIMIZE','REQUIREMENTS_EXTRACT'].includes(context.task)&&
   facts.some(f=>!included.has(f.source)&&!['BACKGROUND','UNSPECIFIED'].includes(f.kind)))issues.add('MISSING_CONDITION');
 if(proposal.review.length)issues.add('CONFIRM');
 return finish();
}
