import {request}from '../recruitment-prompts/instructions.mjs';
import {checkedJob,readContext}from './contract.ts';
import {extract}from './extract.ts';
import {partition}from './basic.mjs';

const signals=[
 ['UNSPECIFIED',/未(?:提供|说明|注明|明确)|\b(?:not (?:provided|specified|stated)|unspecified|not been supplied)\b/iu],
 ['PROHIBITED',/禁止|不得|严禁|\b(?:prohibited|forbidden|must\s+not)\b/iu],
 ['PREFERRED',/优先|加分|更好|\b(?:preferred|a plus|nice to have)\b/iu],
 ['NOT_REQUIRED',/不需要|无需|不要求|非必需|不强制|\b(?:not (?:required|needed|mandatory)|no .+ required)\b/iu],
 ['OPTIONAL',/可选|\boptional\b/iu],
 ['REQUIRED',/必须|必需|必备|需要|要求(?:掌握|具备|熟悉|使用|能够|会|有)|至少(?:具备|掌握|会|拥有|满足)|\b(?:mandatory|must|required|essential)\b/iu]
];
function classify(text){
 // Only consume the modal inside a negative phrase, not a later positive clause.
 const positive=text.replace(/\bmust\s+not\b|\bnot\s+(?:required|needed|mandatory)\b|\bno\s+[^.!?,;]+?\s+required\b|不需要|不要求|无需|未要求/giu,' ');
 const strengths=signals.filter(([key,re])=>re.test(key==='REQUIRED'?positive:text)).map(([key])=>key);
 const logic=[];
 if(/如果|若|\bif\b/iu.test(text))logic.push('CONDITIONAL');
 if(/之一|任一|至少|\bat least\b/iu.test(text))logic.push('AT_LEAST_N');
 if(/\bor\b|或者|或/iu.test(text))logic.push('OR');
 if(/\band\b|并且|和|与/iu.test(text))logic.push('AND');
 if(/\bno\b|\bnot\b|禁止|不要求|无需/iu.test(text))logic.push('NOT');
 const kind=strengths[0]??'UNSPECIFIED';
 const complex=strengths.length>1;
 const review=complex||logic.includes('CONDITIONAL')||logic.includes('AT_LEAST_N')||(logic.includes('OR')&&logic.includes('AND'));
 return {kind:complex?'AMBIGUOUS':kind,logic,review,numbers:text.match(/\d+(?:\.\d+)?(?:[-–]\d+)?/gu)??[]};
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
 for(const s of sources){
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
   if(target==='background'&&meta.kind!=='UNSPECIFIED')target='qualifications';
   if(target==='duties')meta.kind='RESPONSIBILITY';
   else if(['company','background'].includes(target)&&meta.kind==='UNSPECIFIED')meta.kind='BACKGROUND';
   cols[target].push(linked({text,start,end,...meta,review:meta.review||s.review||target==='unconfirmed'}));
  }
 }
 for(const p of pred){
  const key=p.start+':'+p.end;if(seen.has(key))continue;seen.add(key);
  const parent=Object.entries(cols).flatMap(([lane,rows])=>rows.filter(r=>r.start<=p.start&&p.end<=r.end).map(r=>({lane,r}))).at(0);
  if(!parent||['company','benefits','duties','unconfirmed'].includes(parent.lane)||p.negated||p.excluded||p.ambiguous||p.conflict?.length||['NOT_REQUIRED','PROHIBITED'].includes(parent.r.kind))continue;
  const language=p.category==='languages'||/^(?:中文|英语|英文|普通话|粤语|汉语|法语|日语|德语|西班牙语|English|Mandarin|Cantonese|French|Spanish|German|Japanese)$/iu.test(p.text);
  cols[language?'languages':p.category==='tools'?'tools':'skills'].push(linked({...p,kind:parent.r.kind,review:true}));
 }
 // A suggestion is bound to this job revision. It is never an automatic filter.
 return {version:'lanes-1.0',sources,columns:cols,revision,organization:access.org,reviewOnly:true,applied:false};
}
