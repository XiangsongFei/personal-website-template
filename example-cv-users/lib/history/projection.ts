import {filename} from '../assets/contract.ts';
import {BusinessError,uuid} from '../business/protocol.mjs';
import {textPayload} from '../business/text-publication.mjs';
import {isTextSection,validateTextContent} from '../editor/resume-text.ts';
import {readPublicationPublicText} from '../publication/public-text.ts';
import {actions,sections,type Activity,type Content,type Field,type HistoryPage,type Section,type Version,type VersionDetail} from './model.ts';

export type HistoryView='activity'|'versions'|'version';
type RecordValue=Record<string,unknown>;
function invalid():never{throw new BusinessError('INVALID_INPUT',400);}
function unavailable():never{throw new BusinessError('HISTORY_UNAVAILABLE',503);}
const object=(value:unknown):RecordValue=>value&&typeof value==='object'&&!Array.isArray(value)?value as RecordValue:unavailable();
const isSection=(value:unknown):value is Section=>sections.some(section=>section===value);
const boundedString=(value:unknown,max:number):value is string=>typeof value==='string'&&value.length<=max&&!value.includes('\0');
const validTime=(value:unknown):value is string=>typeof value==='string'&&value.length<=35&&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(value)&&Number.isFinite(Date.parse(value));
const validRevision=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
const validSlot=(value:unknown):value is string=>typeof value==='string'&&(['avatar','pdf-zh','pdf-en'].includes(value)||value.startsWith('project:')&&uuid(value.slice(8)));
const versionId=(value:unknown,publishing=false):value is string=>{
  if(typeof value!=='string')return false;
  const [section,revision]=value.split(':');
  return isSection(section)&&(publishing||section!=='publication')&&/^[1-9]\d{0,15}$/.test(revision??'')&&validRevision(Number(revision))&&value===section+':'+revision;
};
const cursorFormat=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9+/_=-]{1,320}$/.test(value);

function date(value:string){
  if(!/^\d{4}-\d\d-\d\d$/.test(value))return invalid();
  const parsed=new Date(value+'T00:00:00Z');
  if(!Number.isFinite(+parsed)||parsed.toISOString().slice(0,10)!==value)return invalid();
  return value;
}
export function historyQuery(view:HistoryView,query:URLSearchParams,id?:string,publishing=false){
  if(view==='version'){
    if(query.size||!versionId(id,publishing))return invalid();
    return {id};
  }
  if(id)return invalid();
  const allowed=['search','section','from','through','cursor',...(view==='activity'?['action']:[])];
  const result:Record<string,string>={};
  for(const [key,value] of query){
    if(!allowed.includes(key)||Object.hasOwn(result,key))return invalid();
    if(key==='search'){
      if(!boundedString(value,80)||Array.from(value).some(character=>character.charCodeAt(0)<32))return invalid();
      result.search=value.trim();
    }
    if(key==='section'&&(!isSection(value)||(!publishing&&value==='publication')))return invalid();
    if(key==='action'&&(!actions.some(action=>value===action)||
      (!publishing&&['republish','update-publication'].includes(value))))return invalid();
    if(key==='cursor'&&!cursorFormat(value))return invalid();
    if(key!=='search')result[key]=key==='from'||key==='through'?date(value):value;
  }
  if(result.from&&result.through&&result.from>result.through)return invalid();
  return result;
}

function parseVersion(value:unknown,publishing:boolean):Version{
  const {id,at,section,number,kind}=object(value);
  if(!versionId(id,publishing)||!validTime(at)||!isSection(section)||!validRevision(number)||
    id!==section+':'+number||kind!==(section==='publication'?'published':'revision'))return unavailable();
  return {id,at,section,number,kind:section==='publication'?'published':'revision'};
}
function parseActivity(value:unknown,publishing:boolean):Activity{
  const {id,at,section,revision,slot,action,versionId:related}=object(value);
  if(section==='publication'){
    if(!publishing||!validTime(at)||!validRevision(revision)||revision<1||id!=='publication-event:'+revision||slot!==undefined)
      return unavailable();
    if(action==='unpublish'){
      if(related!==undefined)return unavailable();
    }else if(!(action==='publish'||action==='update-publication'||action==='republish')||
      !versionId(related,true)||!related.startsWith('publication:')||Number(related.slice('publication:'.length))>revision)
      return unavailable();
    return {id,at,section,action,revision,versionId:related as string|undefined};
  }
  if(action==='create-share'||action==='revoke-share'){
    if(typeof id!=='string'||!/^share-event:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)||
      section!=='files'||!validTime(at)||related!==undefined||slot!==undefined||revision!==undefined)return unavailable();
    return {id,at,section,action};
  }
  if(!boundedString(id,100)||!id||!validTime(at)||!isSection(section)||
    !(action==='save'||action==='assign'||action==='remove'||action==='upload'||action==='publish'||action==='unpublish')||
    revision!==undefined&&!validRevision(revision)||related!==undefined&&!versionId(related)||
    slot!==undefined&&!validSlot(slot))return unavailable();
  return {id,at,section,revision,slot,action,versionId:related};
}

export function parseHistoryPage(value:unknown,view:Exclude<HistoryView,'version'>,publishing=false):HistoryPage<Activity|Version>{
  const {items,next}=object(value);
  if(!Array.isArray(items)||items.length>20||next!==null&&!cursorFormat(next))return unavailable();
  const output=items.map((row:unknown)=>view==='activity'?parseActivity(row,publishing):parseVersion(row,publishing));
  if(new Set(output.map(row=>row.id)).size!==output.length||
    output.some((row,index)=>index>0&&Date.parse(output[index-1].at)<Date.parse(row.at)))return unavailable();
  return {items:output,next};
}

function fields(value:unknown,locale?:'zh'|'en'):Field[]{
  return value===undefined?[]:Object.entries(object(value)).flatMap(([key,value])=>
    typeof value==='string'?[{key,locale,value}]:value===null?[]:unavailable());
}
const translations=(value:unknown)=>value===undefined?[]:(['zh','en'] as const).flatMap(locale=>fields(object(value)[locale],locale));

export function contentFromRevision(section:Section,value:unknown):Content{
  const result:Content={fields:[],groups:[],files:[]};
  if(section==='publication'){
    const content=readPublicationPublicText(value);
    if(!content)return unavailable();
    for(const locale of ['zh','en'] as const){
      const {name,introduction}=content[locale];
      result.fields.push({key:'name',locale,value:name},{key:'introduction',locale,value:introduction});
    }
    return result;
  }
  if(section==='files'){
    if(!Array.isArray(value)||value.length>100)return unavailable();
    result.files=value.map(file=>{
      const {slot,name,version}=object(file);
      const displayName=filename(name);
      if(!validSlot(slot)||!displayName||!uuid(version)||typeof version!=='string')return unavailable();
      return {slot,name:displayName,version};
    });
    if(new Set(result.files.map(file=>file.slot)).size!==result.files.length)return unavailable();
    return result;
  }
  if(section==='introduction'){
    const payload=textPayload(value) as {entries:{id:string;translations:Partial<Record<'zh'|'en',string>>}[]};
    result.groups=[{key:'records',items:payload.entries.map(row=>({id:row.id,
      fields:(['zh','en'] as const).flatMap(locale=>typeof row.translations[locale]==='string'?
        [{key:'text',locale,value:row.translations[locale]!}]:[])}))}];
    return result;
  }
  if(!isTextSection(section))return unavailable();
  const content=object(validateTextContent(section,value));
  result.fields=[...fields(content.shared),...translations(content.translations),...translations(content.navigation)];
  for(const key of ['entries','focus','status']){
    const rows=content[key];
    if(!Array.isArray(rows))continue;
    const groupKey=key==='entries'?'records':key;
    result.groups.push({key:groupKey,items:rows.map(input=>{
      const row=object(input);
      if(typeof row.id!=='string')return unavailable();
      const values=[...translations(row.translations),...fields({category:row.category??null,statusType:row.statusType??null})];
      if(row.methods){
        for(const locale of ['zh','en'] as const){
          const methods=object(row.methods)[locale] as {id:string;value:string}[];
          result.groups.push({key:'methods:'+row.id+':'+locale,items:methods.map(({id,value})=>({id,fields:[{key:'method',locale,value}]}))});
        }
      }
      return {id:row.id,fields:values};
    })});
  }
  return result;
}

export function parseVersionDetail(value:unknown,id?:string,publishing=false):VersionDetail{
  const {version:raw,content,current}=object(value);
  const version=parseVersion(raw,publishing);
  if(version.id!==id||(version.kind==='published'&&current!==null))return unavailable();
  return {version,content:contentFromRevision(version.section,content),
    current:current===null?null:contentFromRevision(version.section,current)};
}
