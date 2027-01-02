import type {LocalDraft,ContentLocale} from '../editor/draft.ts';
import {skillCategory} from '../editor/records.ts';
import {parseJob,jobSpec,type Line} from './job-text.ts';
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

type Ref={field:Source;line:number;term:string};
function references(fragments:Fragments,selected:Source[]){
 if(!selected.length||new Set(selected).size!==selected.length)throw Error('SELECT');
 return selected.flatMap(field=>{
  checkSource(field);
  const text=Object.hasOwn(fragments,field)?fragments[field]:null;
  if(typeof text!=='string'||!text.trim()||text.length>limit)throw Error('FIELD');
  return text.split(/\r?\n/).flatMap((v,i)=>v.split(/[,，、;；]/u)
   .map(term=>({field,line:i+1,term:term.trim()})).filter(r=>r.term));
 });
}

function match(line:Line,refs:Ref[]){
 if(line.strength==='waived'||line.field==='years')return [];
 const field=line.field;
 const aliases=line.values.flatMap(code=>terms[field][code]).map(s=>s.toLowerCase());
 // Exact named entries only. Prose, negation and imprecise evidence are never skill claims.
 return refs.filter(r=>(field==='skills'?['skills','projects','experience','education','custom'].includes(r.field):r.field==='preferences')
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
    return {status,kind:line.strength,quote:line.quote,label:spec.conditions[i].quote,evidence};
   });
   return {rows,unparsed,error:!rows.length&&!unparsed.length?'empty':''};
  }catch{
   return {rows:[],unparsed:[],error:job.trim()?'limit':'empty'};
  }
 });
}
