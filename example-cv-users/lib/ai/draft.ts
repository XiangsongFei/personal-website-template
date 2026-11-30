import {assetId} from '../assets/contract.ts';
import type {LocalDraft} from '../editor/draft.ts';
import {educationCategory,educationTitle,editTranslation,skillCategory,type DraftTranslations} from '../editor/records.ts';
import {translationField,type TranslationSection} from './translation-fields.ts';
import type {AiLanguage,AiTarget} from './contract.ts';

export type DraftLocation={section:TranslationSection;item?:string;field?:string};
export type AiDraftSnapshot=Record<AiLanguage,string>;
export type AiBaseline={siteId:string;revision:number;record?:{id:string}|null;content?:unknown};

export function aiDraftTarget(location:DraftLocation,baseline:AiBaseline|undefined):AiTarget|null{
  const field=location.field??'description';
  const rule=translationField(location.section,field);
  if(!rule||!baseline)return null;
  let recordId:string|null=null;
  if(rule.record==='introduction'){
    recordId=baseline.record?.id??null;
    if(recordId!==null&&!assetId(recordId))return null;
  }else if(rule.record!=='none'){
    const prefix=rule.record==='entry'?'local-':rule.record+':local-';
    const id=location.item?.startsWith(prefix)?location.item.slice(prefix.length):undefined;
    if(!assetId(id)||!baseline.content||typeof baseline.content!=='object')return null;
    const group=rule.record==='entry'?'entries':rule.record;
    const entries=(baseline.content as Record<string,unknown>)[group];
    if(!Array.isArray(entries)||!entries.some(row=>row?.id===id))return null;
    recordId=id;
  }
  return {section:location.section,field,siteId:baseline.siteId,revision:baseline.revision,recordId};
}

type TranslationValue=string|null|undefined;
type TextMap=DraftTranslations<Record<string,TranslationValue>>;
export function aiField(draft:LocalDraft,location:DraftLocation):AiDraftSnapshot|undefined{
  const {section,item}=location;
  const field=location.field??'description';
  const rule=translationField(section,field);
  if(!rule)return;
  let entries:TextMap|undefined;
  let key=field;
  switch(section){
    case 'introduction':return {...draft.introduction};
    case 'profile':entries=draft.profile.translations;break;
    case 'links':entries=draft.links.translations;break;
    case 'site-text':
      entries=draft[section].translations;
      if(field.startsWith('nav:')){entries=draft[section].navigation;key=field.slice(4);}
      break;
    case 'contact':
      if(rule.record==='focus'||rule.record==='status'){
        const group=rule.record;
        entries=draft.contact[group].find(row=>group+':'+row.clientId===item)?.translations;
        key=field.split('.')[1];
      }else entries=draft.contact.translations;
      break;
    case 'education':{
      const row=draft.education.find(row=>row.clientId===item);
      if(!row)return;
      const category=educationCategory(row);
      if((field==='courseTitle'||field==='courseDescription')&&category!=='summerSchool'||field==='customCategoryLabel'&&category!=='custom')return;
      if(field==='title')return {zh:educationTitle(row,'zh'),en:educationTitle(row,'en')};
      entries=row.translations;
      break;
    }
    case 'skills':{
      const row=draft.skills.find(row=>row.clientId===item);
      if(field==='title'&&row&&skillCategory(row)!=='custom')return;
      entries=row?.translations;
      break;
    }
    default: entries=draft[section].find(row=>row.clientId===item)?.translations;
  }
  if(entries)return {zh:entries.zh?.[key]??'',en:entries.en?.[key]??''};
}
export function adoptAiDraft(draft:LocalDraft,location:DraftLocation,before:AiDraftSnapshot,language:AiLanguage,suggestion:string){
  const {section,item}=location;
  const field=location.field??'description';
  const rule=translationField(section,field);
  const current=aiField(draft,location);
  if(!rule||!suggestion.trim()||suggestion.length>rule.maxLength||rule.format&&/[\r\n]/.test(suggestion)||
    !current||current.zh!==before.zh||current.en!==before.en)return;
  const change=<T extends TextMap>(translations:T,key=field)=>editTranslation(translations,language,{[key]:suggestion}) as T;
  const rows=<T extends {clientId:string;translations:TextMap}>(list:readonly T[],key=field,prefix='')=>
    list.map(row=>prefix+row.clientId===item?{...row,translations:change(row.translations,key)}:row);
  switch(section){
    case 'introduction':return {...draft,introduction:{...draft.introduction,[language]:suggestion}};
    case 'profile':return {...draft,profile:{...draft.profile,translations:change(draft.profile.translations)}};
    case 'links':return {...draft,links:{...draft.links,translations:change(draft.links.translations)}};
    case 'site-text':return {...draft,[section]:field.startsWith('nav:')?
      {...draft[section],navigation:change(draft[section].navigation,field.slice(4))}:
      {...draft[section],translations:change(draft[section].translations)}};
    case 'contact':
      if(rule.record==='focus'||rule.record==='status')return {...draft,contact:{...draft.contact,
        [rule.record]:rows(draft.contact[rule.record],field.split('.')[1],rule.record+':')}};
      return {...draft,contact:{...draft.contact,translations:change(draft.contact.translations)}};
    default:return {...draft,[section]:rows<{clientId:string;translations:TextMap}>(draft[section])} as LocalDraft;
  }
}
