import {assetId} from '../assets/contract.ts';
import type {LocalDraft} from '../editor/draft.ts';
import {editTranslation} from '../editor/records.ts';
import type {AiLanguage,AiSection,AiTarget} from './contract.ts';

export type DraftLocation={section:AiSection;item?:string;field?:AiTarget['field']};
export type AiDraftSnapshot=Record<AiLanguage,string>;
export type AiBaseline={siteId:string;revision:number;record?:{id:string}|null;content?:unknown};

export function aiDraftTarget(location:DraftLocation,baseline:AiBaseline|undefined):AiTarget|null{
  if(!baseline)return null;
  let recordId:string|null;
  if(location.section==='introduction'){
    recordId=baseline.record?.id??null;
    if(recordId!==null&&!assetId(recordId))return null;
  }else{
    const id=location.item?.replace(/^local-/,'');
    const content=baseline.content;
    const entries=content&&typeof content==='object'&&'entries' in content?content.entries:undefined;
    if(!assetId(id)||!Array.isArray(entries)||!entries.some(row=>row?.id===id))return null;
    recordId=id;
  }
  return {section:location.section,field:location.field??'description',siteId:baseline.siteId,revision:baseline.revision,recordId};
}
export function aiField(draft:LocalDraft,location:DraftLocation):AiDraftSnapshot|undefined{
  if(location.section==='introduction')return {...draft.introduction};
  const row=draft[location.section].find(item=>item.clientId===location.item);
  const field=location.field??'description';
  if(row)return {zh:row.translations.zh?.[field]??'',en:row.translations.en?.[field]??''};
}
export function adoptAiDraft(draft:LocalDraft,location:DraftLocation,before:AiDraftSnapshot,language:AiLanguage,suggestion:string){
  const current=aiField(draft,location);
  if(!suggestion||!current||current.zh!==before.zh||current.en!==before.en)return;
  if(location.section==='introduction')return {...draft,introduction:{...draft.introduction,[language]:suggestion}};
  if(location.section==='experience')return {...draft,experience:draft.experience.map(row=>row.clientId===location.item?
    {...row,translations:editTranslation(row.translations,language,{[location.field??'description']:suggestion})}:row)};
  return {...draft,projects:draft.projects.map(row=>row.clientId===location.item?
    {...row,translations:editTranslation(row.translations,language,{[location.field??'description']:suggestion})}:row)};
}
