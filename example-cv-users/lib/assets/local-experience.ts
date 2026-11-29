import {assetId, assetLimit, assetMime, filename, maxFiles, slotKind, type AssetKind} from './contract.ts';
import {watchAccountSession} from '../account/session-change.ts';

export type ExperienceAsset = {id:string; name:string; kind:AssetKind; size:number; state:'local'};
type Notice = 'checking'|'selected'|'invalid'|'full';
type Entry = {asset:ExperienceAsset; blob:Blob};
type Experience = {
  scope:string;
  lifetime:AbortController;
  files:ReadonlyMap<string,Entry>;
  references:Readonly<Record<string,string>>;
  notice?:Notice;
  checkingSlot?:string;
};

const storageLimit=16*1024*1024;
const listeners=new Set<()=>void>();
const urls=new Set<string>();
let current:Experience|undefined;
let unsubscribe:(()=>void)|undefined;

function publish(next:Experience|undefined){
  current=next;
  for(const listener of listeners)listener();
}
export function subscribeFileExperience(listener:()=>void){
  listeners.add(listener);
  return ()=>{listeners.delete(listener);};
}
export function readFileExperience(scope?:string){
  return current?.scope===scope?current:undefined;
}
export function clearFileExperience(){
  if(!current)return;
  current.lifetime.abort();
  for(const url of urls)URL.revokeObjectURL(url);
  urls.clear();
  unsubscribe?.();
  unsubscribe=undefined;
  window.removeEventListener('pagehide',clearFileExperience);
  publish(undefined);
}
export function startFileExperience(scope:string){
  if(readFileExperience(scope))return;
  clearFileExperience();
  window.addEventListener('pagehide',clearFileExperience);
  unsubscribe=watchAccountSession(clearFileExperience,true);
  publish({scope,lifetime:new AbortController(),files:new Map(),references:{}});
}

export function experienceBlob(lifetime:AbortController,id:string){
  if(!lifetime.signal.aborted&&current?.lifetime===lifetime)return current.files.get(id)?.blob;
}
export function experienceUrl(lifetime:AbortController,blob:Blob){
  if(lifetime.signal.aborted||current?.lifetime!==lifetime)return;
  const url=URL.createObjectURL(blob);
  urls.add(url);
  return url;
}
export function releaseExperienceUrl(url:string){
  if(urls.delete(url))URL.revokeObjectURL(url);
}

export async function selectExperienceFile(scope:string,kind:AssetKind,file:File,slot?:string){
  const start=readFileExperience(scope);
  if(!start||start.notice==='checking')return;
  const name=filename(file.name);
  if(!name||file.type!==assetMime(kind)||file.size<1||file.size>assetLimit(kind)){
    publish({...start,notice:'invalid'});
    return;
  }
  const bytes=Array.from(start.files.values()).reduce((sum,{asset})=>sum+asset.size,0);
  if(start.files.size>=maxFiles||bytes+file.size>storageLimit){
    publish({...start,notice:'full'});
    return;
  }
  publish({...start,notice:'checking',checkingSlot:slot});
  let valid=false;
  try{
    const {checkExperienceFile}=await import('./local-file-validation.ts');
    valid=await checkExperienceFile(kind,file,start.lifetime.signal);
  }catch{/* Invalid files are reported in the experience only. */}
  const latest=readFileExperience(scope);
  if(!latest||latest.lifetime!==start.lifetime||start.lifetime.signal.aborted)return;
  if(!valid){publish({...latest,notice:'invalid',checkingSlot:undefined});return;}
  const asset:ExperienceAsset={id:crypto.randomUUID(),name,kind,size:file.size,state:'local'};
  const files=new Map(latest.files);
  files.set(asset.id,{asset,blob:file.slice(0,file.size,assetMime(kind))});
  publish({...latest,files,notice:'selected',checkingSlot:undefined});
  return asset.id;
}

export function assignExperienceFile(scope:string,slot:string,id:string|null,projectIds:readonly string[]){
  const state=readFileExperience(scope);
  const kind=slotKind(slot);
  if(!state||!kind||state.checkingSlot===slot||kind==='image'&&!projectIds.includes(slot.slice(8))||
    (id!==null&&(!assetId(id)||state.files.get(id)?.asset.kind!==kind)))return;
  const references={...state.references};
  if(id===null)delete references[slot];
  else references[slot]=id;
  publish({...state,references});
}

export function experienceProjectIds(rows:readonly {clientId:string}[]){
  return rows.map(row=>row.clientId.startsWith('local-')?row.clientId.slice(6):'').filter(assetId);
}
