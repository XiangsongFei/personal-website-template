import {explicitModals,qualificationMarkers,unresolvedPredicate,qualifiedException} from './qualification.mjs';
import {request}from '../recruitment-prompts/instructions.mjs';
import {checkedJob,readContext}from './contract.ts';
import {extract}from './extract.ts';
import {partition}from './basic.mjs';

const absence=/不必(?:要)?(?!须)|无须|毋须|\b(?:do|does)\s+not\s+need\s+to\b|\b(?:don|doesn)['’]t\s+need\s+to\b/iu;
const signals=[
 ['UNSPECIFIED',/未(?:提供|说明|注明|明确)|\b(?:not (?:provided|specified|stated)|unspecified|not been supplied)\b/iu],
 ['PROHIBITED',/禁止|不得|严禁|\b(?:prohibited|forbidden|must\s+not)\b/iu],
 ['PREFERRED',/优先|加分|更好|\b(?:preferred|a plus|nice to have)\b/iu],
 ['NOT_REQUIRED',/\bneed\s+not\b|不需要|无需|不要求|非必需|非必备|不强制|不是必需|\b(?:not (?:required|needed|mandatory|essential)|no .+ required)\b/iu],
 ['OPTIONAL',/可选|\boptional\b/iu],
 ['REQUIRED',/(?:需|须)(?:具备|掌握|熟悉|使用|能够|会|有)|必须|必需|必备|需要|要求(?:掌握|具备|熟悉|使用|能够|会|有)|至少(?:具备|掌握|会|拥有|满足)|\b(?:mandatory|must|required|essential)\b/iu]
];
const uncertainNegation=/不得不|并非不要求|\bnot\s+(?:optional|unnecessary|not\s+required)\b|(?:并非|不是|不能)(?:不需要|无需|不必|不要求)/iu;
function classify(original){
 // Expand negation only for matching. Keep the exact source and offsets for citations.
 const text=explicitModals(original).replace(/\b(is|are|was|were|do|does|did|need|must)n['’]t\b/giu,'$1 not');
 // Only consume the modal inside a negative phrase, not a later positive clause.
 const negated=absence.test(text)||/\bneed\s+not\b|非必需|非必备|不是必需|未(?:明确)?要求|不(?:需要|要求)|无需|\b(?:not required|no [^.!?,;]+?required)\b/iu.test(text);
 const positive=text.replace(new RegExp(absence.source,'giu'),' ').replace(/非必需|非必备|不是必需|\bneed\s+not\b|\bmust\s+not\b|\bnot\s+(?:required|needed|mandatory|essential)\b|\bno\s+[^.!?,;]+?\s+required\b|(?:不需要|不要求|无需|未(?:明确)?要求)(?:\s*至少(?:具备|掌握|会|拥有|满足)?)?/giu,' ');
 const strengths=signals.filter(([key,re])=>re.test(key==='REQUIRED'?positive:text)).map(([key])=>key);
 if(absence.test(text)&&!strengths.includes('NOT_REQUIRED'))strengths.push('NOT_REQUIRED');
 const logic=[];
 if(/如果|若|\bif\b/iu.test(text))logic.push('CONDITIONAL');
 if(/之一|任一|至少|\bat least\b/iu.test(text))logic.push('AT_LEAST_N');
 if(/\bor\b|或者|或/iu.test(text))logic.push('OR');
 if(/\band\b|并且|和|与/iu.test(text))logic.push('AND');
 if(/\bno\b|\bnot\b|禁止|不要求|无需/iu.test(text))logic.push('NOT');
 const kind=strengths[0]??'UNSPECIFIED';
 const amount=text.match(/(?:至少|at least)\s*([1-9]\d*|one|two|three|four|five|六|五|四|三|两|二|一)|(?:中|其中)\s*(?:的)?([1-9]\d*|一|两|二|三|四|五|六|七|八|九|十)\s*(?:项|种|个|门)/iu);
 const raw=amount?.[1]??amount?.[2];
 const numeric=raw?Number(raw)||({'一':1,'两':2,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9,'十':10,one:1,two:2,three:3,four:4,five:5})[raw.toLowerCase()]:undefined;
 const minimum=numeric??(logic.includes('OR')||/任一|之一|一种|一项/u.test(text)?1:undefined);
 const complex=uncertainNegation.test(text)||unresolvedPredicate(original)||strengths.length>1;
 const review=complex||logic.includes('CONDITIONAL')||logic.includes('AT_LEAST_N')||(logic.includes('OR')&&logic.includes('AND'));
 return {kind:complex?'AMBIGUOUS':kind,negated,minimum,logic,review,numbers:text.match(/\d+(?:\.\d+)?(?:[-–]\d+)?/gu)??[]};
}
// Additional source-level review only. Preserve extraction boundaries, priority and exclusions.
const hintAbsence=/不必(?:要)?(?!须)|无须|毋须|\b(?:do|does)\s+not\s+need\s+to\b|\b(?:don|doesn)['’]t\s+need\s+to\b/iu;
const hintSignals=[
 ['UNSPECIFIED',/未(?:提供|说明|注明|明确)|\b(?:not (?:provided|specified|stated)|unspecified|not been supplied)\b/iu],
 ['PROHIBITED',/\bdo not (?!need\b|require\b)|禁止|不得|严禁|\b(?:prohibited|forbidden|must\s+not)\b/iu],
 ['PREFERRED',/优先|加分|更好|\b(?:preferred|a plus|nice to have|desirable|preferable|an advantage)\b/iu],
 ['NOT_REQUIRED',/\bneed\s+not\b|不需要|无需|不要求|非必需|非必备|不强制|不是必需|\b(?:not (?:required|needed|mandatory|essential|necessary)|no .+ required)\b/iu],
 ['OPTIONAL',/自愿|可自行选择|可选|\boptional\b/iu],
 ['REQUIRED',/(?:需|须)(?=\s*(?:[A-Z]{2,}\b|能|会|懂|听懂|读懂|看懂|理解|独立完成|熟练|掌握|使用|精通|了解|在.{1,35}至少))|(?:需|须)(?:具备|掌握|熟悉|使用|能够|会|有)|必须|必需|必备|需要|(?:^|[。！？])(?:要能|应当|应具备)|要求(?:掌握|具备|熟悉|使用|能够|会|有)|至少(?:具备|掌握|会|拥有|满足)|\b(?:mandatory|must|required|essential)\b/iu]
];
 // Only collapse adjacent strength phrases with no new subject. A new
 // condition or exception following them must remain available for review.
 const enSoft=String.raw`(?:preferred|preferable|desirable|optional|a plus|an advantage|nice to have)`;
 const enFree=String.raw`not (?:essential|required|mandatory|necessary|needed)`;
 const connector=String.raw`(?:\s*,\s*(?:(?:but|though)\s+)?|\s+(?:but|though)\s+)`;
 const forward=new RegExp(String.raw`\b${enSoft}${connector}${enFree}(?: for (?:this|the) (?:role|position|job))?[.!]?$`,'iu');
 const reverse=new RegExp(String.raw`\b${enFree}${connector}(?:(?:is|are|would be)\s+)?${enSoft}[.!]?$`,'iu');
 const zh=/(?:(?:优先|加分|可选|更好)[，,]?(?:但|不过)?(?:不要求|不强制|不是必需)|(?:不要求|不强制|不是必需)[，,]?(?:但|不过)?(?:有则|具备者|有者)?(?:优先|加分|可选|更好))[。！]?$/u;
function advisory(original){
 // Expand negation only for matching. Keep the exact source and offsets for citations.
 // Infer a job condition only where the governing subject is explicit.
 // An arbitrary noun followed by "requires" is not evidence about an applicant.
 const jobSubject=prefix=>/(?:^|\s)(?:we|you|they|applicants?|candidates?|trainees?|interns?|roles?|positions?|jobs?|openings?|employees?|staff|operators?|technicians?|analysts?|engineers?|developers?|designers?|managers?|assistants?|editors?|coordinators?|specialists?|recruiters?|planners?)\s*$/iu.test(prefix);
 // A work activity can also impose a skill. This only changes a review hint.
 const workSkill=(prefix,object)=>(
  /\b(?:assignments?|engagements?|duties|tasks?|contracts?|responsibilities)\s*$/iu.test(prefix)&&
  /^(?:[a-z-]+\s+){0,2}(?:familiarity with|proficiency in|experience (?:in|with)|skills in|knowledge of|ability to|fluency in)\b/iu.test(object)
 )||/\b[\p{L}]{3,}ing\s*$/iu.test(prefix)&&
  !/\b(?:during|morning|evening|meeting|building|opening|thing)\s*$/iu.test(prefix)&&
  /\b(?:experience|knowledge|ability|fluency|proficiency|expertise|skills?|certification|mastery|training|competence|literacy)\b|\b[A-Z][A-Z0-9+#]{1,10}\b/u.test(object);
 const explicitOptional=/\boptional\b|可选/iu.test(original);
 const uncertainWaiver=/\bnot (?:always|necessarily|universally|normally|usually|generally|typically) compulsory\b/iu.test(original);
 const normalized=(explicitOptional?original:qualificationMarkers(original))
  .replace(/\bno (?:less|fewer) than\b/giu,'at least')
  .replace(/\bno (?:more|greater) than\b/giu,'at most')
  .replace(/\b(?:non[- ]?|not (?:strictly )?)compulsory\b/giu,'not required')
  // Only normalize review hints. Keep all cited slices and hard filters unchanged.
  .replace(/\boptional,?\s+not an? (?:advantage|bonus|asset)\b/giu,'optional')
  .replace(/\b(?:is|are|would be) (?:an asset|a bonus|a benefit)\b/giu,(m,pos,str)=>{
   // Bare perks and employer promises are not evidence about an applicant.
   const subject=str.slice(0,pos).split(/[,;:.!?]/u).at(-1);
   const qualification=/\b(?:degrees?|certificat(?:es?|ions?)|licenses?|licences?|experience|expertise|proficiency|knowledge|skills?|training|fluency|qualifications?|portfolio|familiarity|ability)\b/iu.test(subject);
   return qualification&&!explicitOptional&&!/\b(?:not|no|without|never)\b/iu.test(original)?'is preferred':m;
  })
  .replace(/\bno ([^,.!?;]+?) (?:is |are )?(?:necessary|essential|needed|mandatory|compulsory)\b/giu,'no $1 required')
  .replace(/\bnot (?:mentioned|indicated|disclosed)\b/giu,'not specified')
  .replace(/\bnot compulsory\b/giu,'not required')
  .replace(/\bcompulsory\b/giu,'mandatory')
  .replace(/不(?:作|做)?硬性要求|并非必需|非必需|非必备/gu,'不要求')
  .replace(/(?:须|需)(?=核对|提交|提供|编制|独立完成|满足|遵守|记录)/gu,(m,pos,str)=>
   /(?:无|不|毋|必|无需|不必|非必|没有必|按|所|供)$/u.test(str.slice(0,pos))?m:'必须')
  .replace(/\bnot (?:an? )?(?:prerequisite|requirement|necessity)\b/giu,m=>explicitOptional?m:'not required')
  .replace(/\b(?:is|are|would be) (?:helpful|beneficial)\b/giu,m=>explicitOptional?m:'is preferred')
  .replace(/\b(?:may be (?:included|submitted) voluntarily|is voluntary|are voluntary)\b/giu,'optional')
  .replace(/\b(?:requires|require)\s+(?=[\p{L}])/giu,(m,pos,str)=>
   (!jobSubject(str.slice(0,pos))&&!workSkill(str.slice(0,pos),str.slice(pos+m.length)))||/\b(?:not|never|may|might|could|rarely|occasionally|no)\s+$/iu.test(str.slice(0,pos))?m:'required ');
 const text=normalized.replace(/\b(is|are|was|were|do|does|did|need|must)n['’]t\b/giu,'$1 not');
 // Only consume the modal inside a negative phrase, not a later positive clause.
 const negativeVerb=/\b(?:do|does) not require\b/iu.test(text);
 const negated=uncertainWaiver||negativeVerb||hintAbsence.test(text)||/\bneed\s+not\b|非必需|非必备|不是必需|未(?:明确)?要求|不(?:需要|要求|强制)|无需|\b(?:not required|no [^.!?,;]+?required)\b/iu.test(text);
 const positive=text.replace(new RegExp(hintAbsence.source,'giu'),' ').replace(/非必需|非必备|不是必需|\bneed\s+not\b|\bmust\s+not\b|\bnot\s+(?:required|needed|mandatory|essential)\b|\bno\s+[^.!?,;]+?\s+required\b|(?:不强制|不需要|不要求|无需|未(?:明确)?要求)(?:\s*至少(?:具备|掌握|会|拥有|满足)?)?/giu,' ');
 const strengths=hintSignals.filter(([key,re])=>re.test(key==='REQUIRED'?positive:text)).map(([key])=>key);
 if((negativeVerb||hintAbsence.test(text))&&!strengths.includes('NOT_REQUIRED'))strengths.push('NOT_REQUIRED');
 const logic=[];
 if(/如果|若|除非|\b(?:unless|if)\b/iu.test(text))logic.push('CONDITIONAL');
 if(/之一|任一|至少|\bat least\b/iu.test(text))logic.push('AT_LEAST_N');
 if(/\bor\b|或者|或/iu.test(text))logic.push('OR');
 if(/\band\b|并且|并(?=能|会|应|须|具备|掌握)|和|与|以及|(?<![涉触达普])及(?!时|格)|[，,]\s*且/iu.test(text))logic.push('AND');
 if(negated||/\bno\b|\bnot\b|禁止|严禁|不得|不强制|不要求|无需|无须/iu.test(text))logic.push('NOT');
 // One-of language expresses a group, not individual required skills.
 // Keep source offsets and the extractor unchanged. Do not infer a minimum
 // from a number of years, a daily quota, a preference or a negative clause.
 const choice=/\b(?:need(?:s)?|require(?:s)?|required|must (?:choose|select|use))\s+(?:only\s+)?(?:one|1)\s+(?:of|from)\b/iu.test(text)||
  /(?:任选|选取|选|选择|提交|提供|掌握|具备)\s*(?:一|1)\s*(?:项|种|份|个|门|款)(?:\s*(?:即|便)可|\s*就行)/u.test(text);
 const modal=/\b(?:needs?|requires?|required|must)\b/iu.exec(text);
 const groupSubject=!modal||jobSubject(text.slice(0,modal.index))||/\b(?:required|must)\b/iu.test(modal[0]);
 const definite=choice&&groupSubject&&!negated&&strengths.every(k=>k==='REQUIRED')&&
  !/(?:自愿|可自行|可选|仅供参考|日常|每天|每周|每日|每月|举例|非强制|不必|无需|无须|不需|不得|不作要求|禁止)|\b(?:optional|never|not|may|daily|each|every|example)\b/iu.test(text);
 if(definite){
  if(!strengths.length)strengths.push('REQUIRED');
  if(!logic.includes('OR'))logic.push('OR');
  if(!logic.includes('AT_LEAST_N'))logic.push('AT_LEAST_N');
  // Chinese "X 与 Y 中选一项" names alternatives within one selection.
  const outside=text.replace(/[^，,。；;]+(?:与|和)[^，,。；;]+中(?:任)?选(?:择|取)?\s*(?:一|1)/gu,'');
  if(outside!==text&&logic.includes('AND')&&!/与|和|并且|以及|且|\band\b/iu.test(outside))logic.splice(logic.indexOf('AND'),1);
 }
 const kind=strengths[0]??'UNSPECIFIED';
 const amount=text.match(/(?:至少|at least)\s*(?:掌握|具备|会|熟悉|精通|满足|选择|选取|拥有)?\s*([1-9]\d*|one|two|three|four|five|六|五|四|三|两|二|一)|(?:中|其中)\s*(?:的)?([1-9]\d*|一|两|二|三|四|五|六|七|八|九|十)\s*(?:项|种|个|门)/iu);
 const raw=amount?.[1]??amount?.[2];
 const numeric=raw?Number(raw)||({'一':1,'两':2,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9,'十':10,one:1,two:2,three:3,four:4,five:5})[raw.toLowerCase()]:undefined;
 const minimum=numeric??(logic.includes('OR')||/任一|之一|一种|一项/u.test(text)?1:undefined);
 // A trailing clarification can qualify the same preference. If another
 // subject intervenes, keep both readings for human review.
 const clarified=strengths.length===2&&strengths.includes('NOT_REQUIRED')&&
   (strengths.includes('PREFERRED')||strengths.includes('OPTIONAL'))&&
   (forward.test(text)||reverse.test(text)||zh.test(text));
 const doubleNegative=uncertainNegation.test(text);
 if(doubleNegative&&!logic.includes('NOT'))logic.push('NOT');
 const complex=unresolvedPredicate(original)||uncertainWaiver||doubleNegative||(strengths.length>1&&!clarified);
 const review=clarified||complex||logic.includes('CONDITIONAL')||logic.includes('AT_LEAST_N')||(logic.includes('OR')&&logic.includes('AND'));
 return {kind:complex?'AMBIGUOUS':clarified?strengths.find(x=>x!=='NOT_REQUIRED'):kind,negated,minimum,logic,review,numbers:text.match(/\d+(?:\.\d+)?(?:[-–]\d+)?/gu)??[]};
}
export function groupJob(authority,source,language,revision){
 const job=checkedJob({jd:source});
 const access=readContext(authority,{purpose:'job_requirements_extract',language,job});
 const context=request('REQUIREMENTS_EXTRACT',language,revision,[{scope:'job',text:job.jd}]);
 let offset=0;
 const sources=context.source.map(s=>{
  const start=source.indexOf(s.text,offset);
  if(start<0)throw Error('SOURCE_RANGE');
  offset=start+s.text.length;
  return {...s,start,end:offset,...classify(s.text)};
 });
 function linked(item){
  if(item.start<0||item.end>source.length||source.slice(item.start,item.end)!==item.text)throw Error('SOURCE_RANGE');
  const ids=sources.filter(s=>s.start<item.end&&s.end>item.start).map(s=>s.id);
  if(!ids.length)throw Error('SOURCE_MISSING');
  return {...item,ids};
 }
 const items=extract(job);
 const {buckets,pred}=partition(source,items);
 const cols={qualifications:[],skills:[],tools:[],languages:[],duties:[],background:[],company:[],benefits:[],location:[],type:[],unconfirmed:[]};
 const seen=new Set();
 const unresolvedSources=new Set();
 for(const s of sources){
  // A comma can introduce an exception. Do not promote a fragment when
  // its governing qualification is unresolved in the complete sentence.
  const unresolved=unresolvedPredicate(s.text);

  const segments=s.text.split(/(?<=[。！？;；])|[，,](?!\d)/u);
  let cursor=0;
  for(const part of segments){
   const text=part.trim();if(!text)continue;
   const pos=s.text.indexOf(text,cursor);cursor=pos+text.length;
   const start=s.start+pos,end=start+text.length;
   const overlaps=items.filter(x=>x.start>=start&&x.end<=end);
   const lane=Object.keys(buckets).find(k=>!['skills','tools'].includes(k)&&buckets[k].some(c=>c.start<end&&c.end>start))??'background';
   let target=lane;
   if(overlaps.some(x=>x.conflict?.length)||/冲突|待确认|未说明|未提供|not specified/iu.test(text))target='unconfirmed';
   else if(/^(?:工作地点|地点|location|work location)\s*[:：]/iu.test(text)||overlaps.some(x=>x.category==='location'))target='location';
   else if(overlaps.some(x=>x.category==='type'||x.category==='mode'))target='type';
   const meta=classify(text);
   if(unresolved&&(unresolvedPredicate(text)||explicitModals(text)!==text||
    ((qualifiedException(s.text)||/[?？]|是否/u.test(s.text))&&meta.kind!=='UNSPECIFIED'))){
    unresolvedSources.add(start);
    meta.kind='AMBIGUOUS';
    meta.review=true;
   }
   if(target==='background'&&meta.kind!=='UNSPECIFIED')target='qualifications';
   if(target==='duties')meta.kind='RESPONSIBILITY';
   else if(['company','background'].includes(target)&&meta.kind==='UNSPECIFIED')meta.kind='BACKGROUND';
   cols[target].push(linked({text,start,end,...meta,review:meta.review||s.review||target==='unconfirmed'}));
  }
 }
 // Derived tokens are output only. Freeze the source-clause search space before adding them.
 const parents=Object.entries(cols).flatMap(([lane,rows])=>rows.map(r=>({lane,r})));
 for(const p of pred){
  const key=p.start+':'+p.end;if(seen.has(key))continue;seen.add(key);
  const parent=parents.find(({r})=>r.start<=p.start&&p.end<=r.end);
  if(!parent||parent.r.negated||['company','benefits','duties','unconfirmed'].includes(parent.lane)||p.negated||p.excluded||p.ambiguous||p.conflict?.length||['NOT_REQUIRED','PROHIBITED'].includes(parent.r.kind))continue;
  const language=p.category==='languages'||/^(?:中文|英语|英文|普通话|粤语|汉语|法语|日语|德语|西班牙语|English|Mandarin|Cantonese|French|Spanish|German|Japanese)$/iu.test(p.text);
  const group=parent.r.logic.some(op=>['OR','AT_LEAST_N','CONDITIONAL'].includes(op))
    ?{kind:parent.r.kind,source:parent.r.ids[0],minimum:parent.r.minimum,logic:parent.r.logic,text:parent.r.text}:null;
  // Keep cited tokens visible for correction. An unresolved predicate
  // must not turn those tokens into positive, independent requirements.
  const annotation=unresolvedSources.has(parent.r.start)?{kind:'AMBIGUOUS',strength:'confirm'}:group?{group,kind:'UNSPECIFIED',strength:'confirm',alternative:true}:{kind:parent.r.kind};
  cols[language?'languages':p.category==='tools'?'tools':'skills'].push(linked({...p,...annotation,review:true}));
 }
 // A suggestion is bound to this job revision. It is never an automatic filter.
 const reviewed=sources.map(row=>{
  const hint=advisory(row.text);
  const changed=(hint.review&&!row.review)||hint.kind!==row.kind||hint.minimum!==row.minimum||
    hint.negated!==row.negated||hint.logic.join('|')!==row.logic.join('|');
  if(!changed)return row;
  return {...row,...hint,review:true,base:{kind:row.kind,logic:row.logic,minimum:row.minimum,negated:row.negated}};
 });
 return {version:'lanes-1.0',sources:reviewed,columns:cols,revision,organization:access.org,reviewOnly:true,applied:false};
}
