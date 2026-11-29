import {assetId, filename, maxFiles, slotKind} from './contract.ts';
import {watchAccountSession} from '../account/session-change.ts';
import {workspaceScopeHeader} from '../editor/introduction-dto.ts';
import {localFileFitsSlot,localFileLimit,identifyLocalFile,localStorageLimit,type LocalMime,type LocalFileKind,type LocalFileFailure} from './local-file-contract.ts';

export type ExperienceAsset = {id:string; name:string; kind:LocalFileKind; mime:LocalMime; size:number; state:'local'};
export type FailedExperienceFile={id:string;name?:string;size:number;mime?:string;kind:LocalFileKind;slot?:string;reason:LocalFileFailure};
type Notice='checking'|LocalFileFailure;
type Entry={asset:ExperienceAsset;blob:Blob;thumbnail?:Blob;lifetime:AbortController};
type Experience = {
  scope:string;
  lifetime:AbortController;
  files:ReadonlyMap<string,Entry>;
  failures:readonly FailedExperienceFile[];
  references:Readonly<Record<string,string>>;
  bytes:number;
  notice?:Notice;
  checkingSlot?:string;
};
type Verification={scope:string;phase:'checking'|'ready'|'ended'|'unavailable';controller:AbortController};

const listeners=new Set<()=>void>();
const urls=new Map<Blob,{id:string;url:string;references:number}>();
const downloadCopies=new WeakMap<Blob,Blob>();
let current:Experience|undefined;
let verified:Verification|undefined;
let unsubscribe:(()=>void)|undefined;
const maxFailureRecords=24;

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
  for(const entry of current?.files.values()??[])entry.lifetime.abort();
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
  return {scope,lifetime:new AbortController(),files:new Map(),failures:[],references:{},bytes:0};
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

function experienceEntry(lifetime:AbortController,id:string){
  if(lifetime.signal.aborted||current?.lifetime!==lifetime)return;
  const entry=current.files.get(id);
  if(entry&&!entry.lifetime.signal.aborted)return entry;
}

export function experienceFileLifetime(lifetime:AbortController,id:string){
  return experienceEntry(lifetime,id)?.lifetime;
}

export function experienceBlob(lifetime:AbortController,id:string,usage:'thumbnail'|'download'|'pdf-preview'|'image-preview'){
  const entry=experienceEntry(lifetime,id);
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
export function experienceUrl(lifetime:AbortController,id:string,blob:Blob){
  if(!experienceEntry(lifetime,id))return;
  const existing=urls.get(blob);
  if(existing){existing.references++;return existing.url;}
  if(urls.size>=96)return;
  const url=URL.createObjectURL(blob);
  urls.set(blob,{id,url,references:1});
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

function recordFailure(state:Experience, details:Omit<FailedExperienceFile,'reason'>, reason:LocalFileFailure){
  const failures=[{...details,reason},...state.failures.filter(entry=>entry.id!==details.id)].slice(0,maxFailureRecords);
  publish({...state,failures,notice:reason,checkingSlot:undefined});
}

export async function selectExperienceFile(scope:string,kind:LocalFileKind,file:File,slot?:string,retry?:string){
  const start=readFileExperience(scope);
  if(!start||start.notice==='checking'||retry&&!start.failures.some(failed=>failed.id===retry))return;
  const name=filename(file.name), identification=identifyLocalFile(kind,file);
  const details={id:retry??crypto.randomUUID(),name,size:file.size,kind,slot,
    mime:'mime' in identification?identification.mime:/^[a-z0-9.+-]{1,40}\/[a-z0-9.+-]{1,60}$/i.test(file.type)?file.type:undefined};
  if(!name){recordFailure(start,details,'filename');return;}
  if('reason' in identification){recordFailure(start,details,identification.reason);return;}
  const {mime}=identification;
  if(file.size<1||file.size>localFileLimit(kind)){recordFailure(start,details,'size');return;}
  if(start.files.size>=maxFiles||start.bytes+file.size>localStorageLimit){recordFailure(start,details,'full');return;}
  publish({...start,notice:'checking',checkingSlot:slot});
  let result:Blob|true|LocalFileFailure|undefined;
  try{
    const {checkExperienceFile}=await import('./local-file-validation.ts');
    result=await checkExperienceFile(file,mime,start.lifetime.signal);
  }catch{/* The reason is unknown if an unexpected browser failure interrupts validation. */}
  const latest=readFileExperience(scope);
  if(!latest||latest.lifetime!==start.lifetime||start.lifetime.signal.aborted)return;
  if(retry&&!latest.failures.some(failed=>failed.id===retry)){
    publish({...latest,notice:undefined,checkingSlot:undefined});return;
  }
  if(!result||typeof result==='string'){recordFailure(latest,details,result??'unavailable');return;}
  const asset:ExperienceAsset={id:crypto.randomUUID(),name,kind,mime,size:file.size,state:'local'};
  const files=new Map(latest.files);
  files.set(asset.id,{asset,blob:file.slice(0,file.size,mime),thumbnail:result===true?undefined:result,lifetime:new AbortController()});
  publish({...latest,files,failures:latest.failures.filter(failed=>failed.id!==retry),
    bytes:latest.bytes+file.size,notice:undefined,checkingSlot:undefined});
  return asset.id;
}

export function removeFailedExperienceFile(scope:string,id:string){
  const state=readFileExperience(scope);
  if(!state||!state.failures.some(failed=>failed.id===id))return;
  publish({...state,failures:state.failures.filter(failed=>failed.id!==id),
    notice:state.notice==='checking'?'checking':undefined});
}

export function removeExperienceFile(scope:string,id:string,confirmedSlots:readonly string[],projectIds:readonly string[]){
  const state=readFileExperience(scope),entry=state?.files.get(id);
  if(!state||!entry)return;
  const references=Object.entries(state.references);
  const actual=references.filter(([slot,asset])=>asset===id&&(!slot.startsWith('project:')||projectIds.includes(slot.slice(8))));
  if(actual.length!==confirmedSlots.length||actual.some(([slot])=>!confirmedSlots.includes(slot)))return;
  const files=new Map(state.files);
  files.delete(id);
  entry.lifetime.abort();
  for(const [blob,resource] of urls){
    if(resource.id!==id)continue;
    URL.revokeObjectURL(resource.url);
    urls.delete(blob);
  }
  publish({...state,files,bytes:state.bytes-entry.asset.size,references:Object.fromEntries(references.filter(([,asset])=>asset!==id))});
}

export function assignExperienceFile(scope:string,slot:string,id:string|null,projectIds:readonly string[]){
  const state=readFileExperience(scope);
  const kind=slotKind(slot);
  const entry=id&&state?.files.get(id);
  if(!state||!kind||state.checkingSlot===slot||kind==='image'&&!projectIds.includes(slot.slice(8))||
    (id!==null&&(!assetId(id)||!entry||entry.lifetime.signal.aborted||!localFileFitsSlot(entry.asset.kind,kind))))return;
  const references={...state.references};
  if(id===null)delete references[slot];
  else references[slot]=id;
  publish({...state,references});
}

export function experienceProjectIds(rows:readonly {clientId:string}[]){
  return rows.map(row=>row.clientId.startsWith('local-')?row.clientId.slice(6):'').filter(assetId);
}
