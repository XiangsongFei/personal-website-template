import {expectedAssetSha256Header,filesPath,parseCatalog,photoLimitBytes,type Catalog} from '../../assets/contract';
import {workspaceScopeHeader} from '../introduction-dto';

export type PictureChoice={catalog:Catalog;avatar:boolean;projects:boolean};
export type PrintPictures=ReadonlyMap<string,string>;

export async function checkReferences(scope:string,catalog:Catalog,signal:AbortSignal){
 const r=await fetch(filesPath,{credentials:'same-origin',redirect:'error',cache:'no-store',
  headers:{[workspaceScopeHeader]:scope},signal:AbortSignal.any([signal,AbortSignal.timeout(10000)])});
 if(!r.ok||r.headers.get(workspaceScopeHeader)!==scope)throw Error('FILES_UNAVAILABLE');
 const latest=parseCatalog(await r.json());
 const refs=(c:Catalog)=>JSON.stringify(Object.entries(c.references).sort());
 if(!latest||latest.siteId!==catalog.siteId||latest.capabilities.photoProfile!==catalog.capabilities.photoProfile||latest.revision!==catalog.revision||refs(latest)!==refs(catalog))throw Error('FILES_CHANGED');
}

export async function loadPictures(scope:string,choice:PictureChoice,slots:Set<string>,urls:Set<string>,signal:AbortSignal){
 const {catalog}=choice;
 const images=new Map<string,string>();
 await checkReferences(scope,catalog,signal);
 for(const [slot,id] of Object.entries(catalog.references)){
  if(slot==='avatar'?!choice.avatar:!choice.projects||!slots.has(slot))continue;
  const file=catalog.files.find(f=>f.id===id&&f.state==='ready'&&f.kind===(slot==='avatar'?'avatar':'image'));
  if(!file)throw Error('FILES_CHANGED');
  const r=await fetch(filesPath+'/'+id+'/content',{cache:'no-store',credentials:'same-origin',redirect:'error',
   headers:{[workspaceScopeHeader]:scope,[expectedAssetSha256Header]:file.sha256},
   signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])});
  if(!r.ok||r.headers.get(workspaceScopeHeader)!==scope||r.headers.get('content-type')!=='image/png')throw Error('IMAGE_UNAVAILABLE');
  const bytes=await r.arrayBuffer();
  if(bytes.byteLength!==file.size||bytes.byteLength>photoLimitBytes(slot==='avatar'?'avatar':'image',catalog.capabilities.photoProfile))throw Error('IMAGE_LENGTH');
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  if(Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')!==file.sha256)throw Error('IMAGE_CHANGED');
  signal.throwIfAborted();
  const url=URL.createObjectURL(new Blob([bytes],{type:'image/png'}));
  urls.add(url);images.set(slot,url);
 }
 return images;
}
