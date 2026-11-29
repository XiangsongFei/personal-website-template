import {assetId, filename, maxFiles, slotKind} from './contract.ts';
import {watchAccountSession} from '../account/session-change.ts';
import {workspaceScopeHeader} from '../editor/introduction-dto.ts';
import {localFileFitsSlot,localFileLimit,localFileMime,localStorageLimit,type LocalMime,type LocalFileKind} from './local-file-contract.ts';

export type ExperienceAsset = {id:string; name:string; kind:LocalFileKind; mime:LocalMime; size:number; state:'local'};
type Notice = 'checking'|'invalid'|'full'|'heif-unsupported'|'heif-unavailable';
type Entry = {asset:ExperienceAsset; blob:Blob; thumbnail?:Blob};
type Experience = {
  scope:string;
  lifetime:AbortController;
  files:ReadonlyMap<string,Entry>;
  references:Readonly<Record<string,string>>;
  bytes:number;
  notice?:Notice;
  checkingSlot?:string;
};
type Verification={scope:string;phase:'checking'|'ready'|'ended'|'unavailable';controller:AbortController};

const listeners=new Set<()=>void>();
const urls=new Map<Blob,{url:string;references:number}>();
const downloadCopies=new WeakMap<Blob,Blob>();
let current:Experience|undefined;
let verified:Verification|undefined;
let unsubscribe:(()=>void)|undefined;
let validating=false;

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
export function fileExperiencePhase(scope?:string){
  return verified?.scope===scope?verified?.phase:undefined;
}
function revokeFiles(){
  current?.lifetime.abort();
  for(const {url} of urls.values())URL.revokeObjectURL(url);
  urls.clear();
}
export function clearFileExperience(){
  revokeFiles();
  verified?.controller.abort();
  verified=undefined;
  unsubscribe?.();
  unsubscribe=undefined;
  window.removeEventListener('pagehide',clearFileExperience);
  publish(undefined);
}
export function retainFileExperience(scope?:string){
  if(verified&&verified.scope!==scope)clearFileExperience();
}
function emptyExperience(scope:string):Experience{
  return {scope,lifetime:new AbortController(),files:new Map(),references:{},bytes:0};
}
export function resetFileExperience(scope:string){
  if(!readFileExperience(scope))return;
  revokeFiles();
  publish(emptyExperience(scope));
}
export function endFileExperience(scope:string){
  if(!verified||verified.scope!==scope)return;
  revokeFiles();
  verified.phase='ended';
  publish(undefined);
}

export async function verifyFileExperience(scope:string,resume=false){
  if(verified?.scope===scope&&(!resume||!['unavailable','ended'].includes(verified.phase)))return;
  if(verified)clearFileExperience();
  const controller=new AbortController();
  const request:Verification={scope,controller,phase:'checking'};
  verified=request;
  window.addEventListener('pagehide',clearFileExperience);
  unsubscribe=watchAccountSession(clearFileExperience,true);
  publish(undefined);
  try{
    const response=await fetch('/dashboard/files',{method:'HEAD',cache:'no-store',redirect:'manual',
      signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12_000)])});
    if(request!==verified||controller.signal.aborted)return;
    if(response.ok&&response.headers.get(workspaceScopeHeader)===scope){
      request.phase='ready';
      publish(emptyExperience(scope));
      return;
    }
  }catch{/* A failed check leaves the file controls disabled. */}
  if(request===verified){
    request.phase='unavailable';
    publish(undefined);
  }
}

export function experienceBlob(lifetime:AbortController,id:string,usage:'thumbnail'|'download'|'pdf-preview'|'image-preview'){
  if(lifetime.signal.aborted||current?.lifetime!==lifetime)return;
  const entry=current.files.get(id);
  if(!entry)return;
  if(usage==='thumbnail')return entry.thumbnail;
  if(usage==='pdf-preview')return entry.asset.mime==='application/pdf'?entry.blob:undefined;
  if(usage==='image-preview')return entry.asset.mime!=='application/pdf'?entry.blob:undefined;
  let download=downloadCopies.get(entry.blob);
  if(!download){
    download=entry.blob.slice(0,entry.blob.size,'application/octet-stream');
    downloadCopies.set(entry.blob,download);
  }
  return download;
}
export function experienceUrl(lifetime:AbortController,blob:Blob){
  if(lifetime.signal.aborted||current?.lifetime!==lifetime)return;
  const existing=urls.get(blob);
  if(existing){existing.references++;return existing.url;}
  if(urls.size>=96)return;
  const url=URL.createObjectURL(blob);
  urls.set(blob,{url,references:1});
  return url;
}
export function releaseExperienceUrl(url:string){
  for(const [blob,entry] of urls){
    if(entry.url!==url)continue;
    if(--entry.references===0){
      urls.delete(blob);
      URL.revokeObjectURL(url);
    }
    return;
  }
}

export async function selectExperienceFile(scope:string,kind:LocalFileKind,file:File,slot?:string){
  const start=readFileExperience(scope);
  if(!start||validating)return;
  const name=filename(file.name),mime=localFileMime(kind,file);
  if(!name||!mime||file.size<1||file.size>localFileLimit(kind)){
    publish({...start,notice:'invalid'});
    return;
  }
  if(start.files.size>=maxFiles||start.bytes+file.size>localStorageLimit){
    publish({...start,notice:'full'});
    return;
  }
  validating=true;
  publish({...start,notice:'checking',checkingSlot:slot});
  let result:Blob|true|'heif-unsupported'|'heif-unavailable'|undefined;
  try{
    const {checkExperienceFile}=await import('./local-file-validation.ts');
    result=await checkExperienceFile(file,mime,start.lifetime.signal);
  }catch{/* Invalid files are reported in the local workspace only. */}
  finally{validating=false;}
  const latest=readFileExperience(scope);
  if(!latest||latest.lifetime!==start.lifetime||start.lifetime.signal.aborted)return;
  if(!result||typeof result==='string'){
    publish({...latest,notice:result??'invalid',checkingSlot:undefined});return;
  }
  const asset:ExperienceAsset={id:crypto.randomUUID(),name,kind,mime,size:file.size,state:'local'};
  const files=new Map(latest.files);
  files.set(asset.id,{asset,blob:file.slice(0,file.size,mime),thumbnail:result===true?undefined:result});
  publish({...latest,files,bytes:latest.bytes+file.size,notice:undefined,checkingSlot:undefined});
  return asset.id;
}

export function assignExperienceFile(scope:string,slot:string,id:string|null,projectIds:readonly string[]){
  const state=readFileExperience(scope);
  const kind=slotKind(slot);
  const entry=id&&state?.files.get(id);
  if(!state||!kind||state.checkingSlot===slot||kind==='image'&&!projectIds.includes(slot.slice(8))||
    (id!==null&&(!assetId(id)||!entry||!localFileFitsSlot(entry.asset.kind,kind))))return;
  const references={...state.references};
  if(id===null)delete references[slot];
  else references[slot]=id;
  publish({...state,references});
}

export function experienceProjectIds(rows:readonly {clientId:string}[]){
  return rows.map(row=>row.clientId.startsWith('local-')?row.clientId.slice(6):'').filter(assetId);
}
