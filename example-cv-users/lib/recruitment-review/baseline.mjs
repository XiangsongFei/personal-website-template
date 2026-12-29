import {request,contract,kinds,fields,operators} from '../recruitment-prompts/instructions.mjs';
import {check} from '../recruitment-prompts/review.mjs';
const identical=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const immutable=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(immutable);Object.freeze(x);}return x;};
const issued=new WeakSet();
const permitted=m=>m?.actor&&m.org&&m.active===true&&m.verified===true&&m.canDraft===true&&['hr','owner','admin'].includes(m.role);
const requireThat=(value,code)=>{if(!value)throw Error(code)};

// resolve() reads the employer's own revision and reviewed field records.
// This path cannot consume a proposal, model citations or generated fact tables.
export function confirmBaseline(authority,job,revision,confirmations){
 const m=authority.membership();requireThat(permitted(m),'DENIED');
 const record=authority.resolve(m.org,job);
 requireThat(record?.org===m.org&&record.job===job&&record.revision===revision,'STALE');
 const {task,language,rows,conditions,groups,roots,conflicts,consent}=record;
 requireThat(rows.every(x=>x.scope!=='profile'||(consent&&x.authorized===true)),'WITHDRAWN');
 const ctx=request(task,language,revision,rows);
 requireThat(Array.isArray(conditions)&&conditions.length>0&&confirmations.length===conditions.length,'CONFIRM_EACH');
 const facts=conditions.map(([index,span,field,kind],i)=>{
  const line=ctx.source[index-1];
  requireThat(line&&span?.trim()&&line.text.includes(span)&&fields.includes(field)&&kinds.includes(kind),'FIELD');
  requireThat(confirmations[i]===true,'CONFIRM_EACH');
  return {source:line.id,span,field,kind};
 });
 requireThat(ctx.source.every(s=>facts.some(f=>f.source===s.id)),'UNCOVERED_SOURCE');
 const nodes=facts.map((_,i)=>({op:'ATOM',args:[i],n:0})),used=new Set();
 for(const [op,args,n=0]of groups){
  requireThat(operators.includes(op)&&op!=='ATOM'&&args.every(k=>Number.isInteger(k)&&k>=0&&k<nodes.length)&&new Set(args).size===args.length,'NODE');
  requireThat(op==='NOT'?args.length===1:op==='CONDITIONAL'?args.length===2:args.length>=2,'ARITY');
  requireThat(op==='AT_LEAST_N'?Number.isInteger(n)&&n>0&&n<=args.length:n===0,'THRESHOLD');
  args.forEach(k=>used.add(k));nodes.push({op,args:[...args],n});
 }
 const inferred=nodes.map((_,i)=>i).filter(i=>!used.has(i));
 requireThat(!roots||identical(inferred,roots),'ROOTS');
 const pairs=conflicts.map(pair=>{
  requireThat(Array.isArray(pair)&&new Set(pair).size>=2&&pair.every(i=>ctx.source[i-1]),'CONFLICT_SOURCE');
  return pair.map(i=>ctx.source[i-1].id);
 });
 const result=immutable({actor:m.actor,org:m.org,job,revision,consent,record:JSON.stringify(record),context:ctx,
  evidence:{revision,task,source:ctx.source,facts,nodes,roots:inferred,conflicts:pairs}});
 issued.add(result);return result;
}
export function assertCurrent(authority,basis){
 const m=authority.membership();
 requireThat(issued.has(basis)&&permitted(m)&&m.actor===basis.actor&&m.org===basis.org,'DENIED');
 requireThat(JSON.stringify(authority.resolve(m.org,basis.job))===basis.record,'STALE');
}
export function replayAdapter(records){
 const copy=structuredClone(records);
 return Object.freeze({type:'recorded',read(context,model){
  const r=copy.find(x=>x.model===model&&x.task===context.task&&x.result?.revision===context.revision&&x.schema===contract);
  requireThat(r&&identical(r.source,context.source)&&r.status==='recorded'&&r.http===200,'NO_RECORD');
  return structuredClone(r.result);
 }});
}
export function suggest(authority,basis,adapter,model){
 assertCurrent(authority,basis);
 requireThat(adapter.type==='recorded','OFFLINE_ONLY');
 const result=adapter.read(basis.context,model);
 const verdict=check(basis.context,result,basis.evidence);
 requireThat(!verdict.issues.some(x=>['CONTEXT','SOURCE','DRAFT_SOURCE','FORMAT','UNVERIFIED_BASELINE'].includes(x)),'INVALID_RESULT');
 return immutable({result,verdict,text:result.draft.map(d=>d.text).join('\n'),model});
}
const plain=t=>t.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim();
const digits=s=>plain(s).match(/\d+(?:[.,]\d+)?/gu)??[];
const protectedTopics=[/工资|薪酬|月薪|年薪|salary|\bpay\b/iu,/元|美元|人民币|[¥$€£]/u,
 /硕士|本科|学位|degree|bachelor|master[’']?s/iu,/福利|补贴|奖金|benefits?|bonus/iu,/录用|淘汰|排名|hire immediately|reject candidate/iu,
 /远程|remote/iu,/持证|certified/iu,/全职|full.time/iu];
function threshold(text,n){
 const candidates=plain(text).match(/(?:至少|at least)[^。！？;；.\n]{0,90}/gu)??[];
 const words=['','一','二','三','四','五','六','七','八','九','十'];
 return candidates.some(x=>{
  const token=x.match(/(?:至少|at least)\s*(\d+|one|two|three|four|five)\b|([一二两三四五六七八九十]|\d+)\s*(?:项|种|个|门)/iu);
  if(!token)return false;
  const raw=token[1]??token[2];
  return raw===String(n)||raw===words[n]||(n===2&&raw==='两')||raw===['','one','two','three','four','five'][n];
 });
}
const approved=new WeakSet();
// Example of a conservative wording gate. The trusted record is resolved
// server-side, separately from the proposal. Never populate this list from the model.
function knownRendering(basis,text){
 const row=JSON.parse(basis.record);
 const tidy=t=>t.normalize('NFC').replace(/\r\n/g,'\n').trim();
 const original=row.rows.map(x=>x.text).join('\n');
 if(tidy(original)===tidy(text))return true;
 const ids=basis.context.source.map(s=>s.id);
 if(!Array.isArray(row.reviewedRenderings))return false;
 return row.reviewedRenderings.some(r=>
  r&&r.revision===basis.revision&&r.task===basis.context.task&&
  r.org===basis.org&&r.job===basis.job&&r.consent===basis.consent&&
  typeof r.editorRevision==='string'&&!!r.editorRevision.trim()&&
  identical(r.sources,ids)&&typeof r.text==='string'&&tidy(r.text)===tidy(text)
 );
}
export function examine(authority,basis,text){
 assertCurrent(authority,basis);
 requireThat(typeof text==='string'&&text.trim()&&text.length<=12000,'EMPTY');
 const original=basis.context.source.map(r=>r.text).join(' '),issues=[];
 if(!identical(digits(text).sort(),digits(original).sort()))issues.push('NUMBERS');
 if(protectedTopics.some(re=>re.test(text)&&!re.test(original)))issues.push('UNSUPPORTED');
 if(/@|https?:|候选人排名|淘汰该|自动录用|拒绝录用|\b(?:rank applicants|hire this candidate)\b/iu.test(text))issues.push('OUT_OF_SCOPE');
 const tasks=['REQUIREMENTS_EXTRACT','JD_OPTIMIZE','JD_GENERATE'];
 if(tasks.includes(basis.context.task)){
  for(const f of basis.evidence.facts){
   if(!['SKILL','TOOL','CERTIFICATE','LANGUAGE','LOCATION'].includes(f.field))continue;
   const key=plain(f.span),found=plain(text).split(/[；;。.!?\n]/u).filter(x=>x.includes(key));
   if(!found.length){issues.push('OMITTED');continue;}
   const line=found.join(' ');
   if(f.kind==='OPTIONAL'&&(!/可选|optional/iu.test(line)||/必须|加分|优先|preferred|required/iu.test(line)))issues.push('OPTIONAL');
   if(f.kind==='PREFERRED'&&(!/优先|加分|preferred|a plus/iu.test(line)||/必须|必需|required|mandatory/iu.test(line)))issues.push('PREFERRED');
   if(f.kind==='REQUIRED'&&/不要求|无需|可选|not required|optional/iu.test(line))issues.push('REQUIRED');
  }
  if(basis.evidence.facts.some(f=>f.kind==='PROHIBITED')&&!/禁止|严禁|不得|must not|prohibited/iu.test(text))issues.push('PROHIBITED');
  if(basis.evidence.facts.some(f=>f.kind==='NOT_REQUIRED')&&!/不要求|无需|免值班|no |not required|not needed/iu.test(text))issues.push('NEGATIVE');
  if(basis.evidence.facts.some(f=>f.kind==='UNSPECIFIED')&&!/未提供|未说明|not (?:provided|specified|supplied)/iu.test(text))issues.push('MISSING');
  if(basis.evidence.conflicts.length&&!/确认|conflict|to be confirmed/iu.test(text))issues.push('CONFLICT');
  for(const n of basis.evidence.nodes){
   if(n.op==='OR'&&!/或|\bor\b/iu.test(text))issues.push('OR');
   if(n.op==='AND'&&!/和|与|及|同时|\band\b/iu.test(text))issues.push('AND');
   if(n.op==='AND'||n.op==='OR'){
    const terms=n.args.map(k=>basis.evidence.nodes[k]).filter(t=>t.op==='ATOM').map(t=>plain(basis.evidence.facts[t.args[0]].span));
    const locs=terms.map(t=>plain(text).indexOf(t));
    if(locs.length>=2&&locs.every(i=>i>=0)){
     const between=plain(text).slice(Math.min(...locs),Math.max(...locs));
     if((n.op==='AND'?/(?:或|\bor\b)/iu:/(?:和|与|\band\b)/iu).test(between))issues.push('GROUP_SCOPE');
    }
   }
   if(n.op==='AT_LEAST_N'&&!threshold(text,n.n))issues.push('THRESHOLD');
   if(n.op==='CONDITIONAL'&&!/若|如果|\bif\b/iu.test(text))issues.push('CONDITIONAL');
  }
 }
 if(!knownRendering(basis,text))issues.push('UNVERIFIED_RENDERING');
 const checked=immutable({basis,text,issues:[...new Set(issues)],manual:true});
 approved.add(checked);return checked;
}
// All applications create a new private draft value. No calls or persistence.
export function adopt(authority,review,edited,manual){
 requireThat(approved.has(review)&&review.text===edited,'RECHECK');
 assertCurrent(authority,review.basis);
 requireThat(!review.issues.length&&manual===true,'HOLD');
 return {text:edited,job:review.basis.job,task:review.basis.context.task,revision:review.basis.revision,dirty:true};
}
