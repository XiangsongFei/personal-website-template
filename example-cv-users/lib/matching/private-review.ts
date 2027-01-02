import type {LocalDraft,ContentLocale} from '../editor/draft.ts';
import {skillCategory} from '../editor/records.ts';
import {parseJob,jobSpec,type Line} from './job-text.ts';
import {describeClauses,scopeLines} from './clause-notes.ts';
export {question} from './job-contrast.ts';
import {terms} from './model.ts';

export const sources={
  skills:['技能','Skills'],projects:['项目','Projects'],experience:['工作经历','Experience'],
  education:['教育','Education'],awards:['荣誉','Awards'],languages:['语言','Languages'],
  preferences:['意向工作地、类型与岗位','Preferred locations, work types and roles'],
  custom:['补充依据','Other evidence']
} as const;
export type Source=keyof typeof sources;
export const keys=Object.keys(sources) as Source[];
export type Fragments=Partial<Record<Source,string>>;
export const limit=3000;
function checkSource(field:Source){
  if(!Object.hasOwn(sources,field))throw Error('SOURCE');
}

// Project one requested section, never a profile, URL, media, contact or unrelated column.
export function previewField(scope:string, workspace:string|undefined,
 read:(scope:string)=>{scope:string;draft:LocalDraft}|undefined,
 field:Source,lang:ContentLocale){
 checkSource(field);
 if(!scope||workspace!==scope)throw Error('SCOPE');
 if(field==='custom'||field==='preferences')return '';
 const local=read(scope);
 if(local?.scope!==scope)throw Error('NO_DRAFT');
 const {draft:d}=local;
 const parts=()=>{
  switch(field){
    case 'skills':case 'languages':
      return d.skills.filter(row=>(skillCategory(row)==='languages')===(field==='languages'))
       .map(row=>row.translations[lang]?.items);
    case 'education':return d.education.flatMap(row=>[row.translations[lang]?.program,row.translations[lang]?.courseDescription]);
    case 'experience':return d.experience.flatMap(row=>[row.translations[lang]?.title,row.translations[lang]?.description]);
    case 'projects':return d.projects.flatMap(row=>[row.translations[lang]?.title,row.translations[lang]?.description,...row.methods[lang].map(m=>m.value)]);
    case 'awards':return d.awards.map(row=>row.translations[lang]?.name);
  }
 };
 const value=parts().filter(Boolean).join('\n').trim();
 if(value.length>limit)throw Error('LONG');
 return value;
}

type Ref={field:Source;line:number;term:string;held?:boolean};
// A comma does not end the scope of a negation or a sentence.
// Only accept explicit lists, never the tail of a narrative. A product not
// in the evidence vocabulary can appear in a list but cannot prove a match.
const positive=new Set(Object.values(terms).flatMap(d=>Object.values(d).flat()).map(x=>x.toLowerCase()));
function namedList(parts:string[]){
 return parts.every(s=>positive.has(s.toLowerCase())||
  /^(?:R|Power BI|Tableau|SketchUp|AutoCAD|Lumion|AWS|Oracle|SAS|SPSS|JavaScript|PowerPoint|Photoshop|MATLAB|C#|HTML|Linux|[A-Z][A-Z0-9]{1,16}(?:-[A-Z0-9]{1,20})*-\d{1,8})$/u.test(s)&&
  !/(?:^|-)(?:NO|NOT|NEVER|WITHOUT|EXCEPT|EXCLUDE|UNUSED|NONE|NEITHER|MISSING|UNKNOWN|PLAN|LACK|DESIRED|WANT|LEARN|NEED)(?:-|$)/iu.test(s));
}
function references(fragments:Fragments,selected:Source[]){
 if(!selected.length||new Set(selected).size!==selected.length)throw Error('SELECT');
 return selected.flatMap(field=>{
  checkSource(field);
  const text=Object.hasOwn(fragments,field)?fragments[field]:null;
  if(typeof text!=='string'||!text.trim()||text.length>limit)throw Error('FIELD');
  return scopeLines(text).flatMap<Ref>(({raw:v,hold},i)=>{
   if(hold)return v.trim()?[{field,line:i+1,term:v.trim(),held:true}]:[];
   const parts=v.split(/[,，、;；]/u).map(t=>t.trim()).filter(Boolean);
   if(!parts.length)return [];
   // Keep nonempty free text available to review, not as an individual term.
   return (namedList(parts)?parts:[v.trim()]).map(term=>({field,line:i+1,term}));
  });
 });
}

function match(line:Line,refs:Ref[]){
 if(line.strength==='waived'||line.field==='years')return [];
 const field=line.field;
 const aliases=line.values.flatMap(code=>terms[field][code]).map(s=>s.toLowerCase());
 // Exact named entries only. Prose, negation and imprecise evidence are never skill claims.
 return refs.filter(r=>!r.held&&(field==='skills'?['skills','projects','experience','education','custom'].includes(r.field):r.field==='preferences')
   &&aliases.includes(r.term.toLowerCase())).slice(0,3);
}
export function privateReview(jobs:string[],fragments:Fragments,selected:Source[],consent:boolean,lang:ContentLocale){
 if(consent!==true)throw Error('CONSENT');
 if(!jobs.length||jobs.length>10||!jobs.some(s=>s.trim()))throw Error('JOBS');
 const refs=references(fragments,selected);
 if(!refs.length)throw Error('FIELD');
 return jobs.map(job=>{
  try{
   const {lines,unparsed}=parseJob(job);
   const spec=jobSpec(lines,lang);
   const rows=lines.map((line,i)=>{
    const manual=unparsed.includes(line.quote);
    const evidence=manual?[]:match(line,refs);
    const status=manual?'manual':line.strength==='waived'?'waived':evidence.length?'reference':'unknown';
    return {status,kind:line.strength,field:line.field,quote:line.quote,label:spec.conditions[i].quote,evidence};
   });
   return {rows,unparsed,annotations:describeClauses(unparsed,lang),error:!rows.length&&!unparsed.length?'empty':''};
  }catch{
   return {rows:[],unparsed:[],error:job.trim()?'limit':'empty'};
  }
 });
}

// Show exact skills only; no implicit claims about ability. Keep OR groups intact.
export function prepNotes(job:ReturnType<typeof privateReview>[number]){
 const rows=job.rows.filter(x=>x.field==='skills'&&x.status!=='manual');
 const collect=(values:string[])=>[...new Set(values)];
 const keywords=collect(rows.filter(x=>x.status==='reference').flatMap(x=>x.evidence.map(r=>r.term)));
 const needed=collect(rows.filter(x=>x.status==='unknown'&&x.kind==='required').map(x=>x.quote));
 const plus=collect(rows.filter(x=>x.status==='unknown'&&x.kind==='preferred').map(x=>x.quote));
 return {keywords,needed,plus};
}
