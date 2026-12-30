import {assetId,assetKind,assetLimit,assetMime,assetSha256,type AssetKind} from './contract.ts';
import {assetObjectKey} from '../business/asset-protocol.mjs';
import {deny,sha256} from '../business/protocol.mjs';

type Scope={siteId:string,assetId:string,objectVersion:string,kind:AssetKind,size:number,sha256:string};
type Receipted=Scope & {nativeVersion:string};
const unavailable=()=>deny('ASSET_UNAVAILABLE',503);
const missing=()=>deny('ASSET_NOT_AVAILABLE',404);
const notFound=()=>new Response(null,{status:404,headers:{'Cache-Control':'private, no-store'}});
const enc=new TextEncoder();
function storageKey(s:Scope,profile?:"png-v2"){
  if(![s.siteId,s.assetId,s.objectVersion].every(assetId)||!assetKind(s.kind)||
    !Number.isSafeInteger(s.size)||s.size<1||s.size>assetLimit(s.kind,profile)||!assetSha256(s.sha256))return unavailable();
  return assetObjectKey({site_id:s.siteId,asset_id:s.assetId,object_version:s.objectVersion,mime_type:assetMime(s.kind)});
}
async function pin(key:string,v:string){
  if(typeof v!=='string'||!v||v.length>256)return unavailable();
  // The catalog uses a UUID-shaped field. Scope this provider's opaque
  // version to its immutable key without exposing the provider value.
  const h=await sha256(enc.encode(JSON.stringify(['ecv-r2-object-pin/v1',key,v])));
  return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20,32)].join('-');
}
export async function getPinnedR2(bucket:Pick<R2Bucket,'get'>,scope:Receipted,signal:AbortSignal,profile?:"png-v2"){
  if(typeof bucket?.get!=='function'||!assetId(scope.nativeVersion))return unavailable();
  const key=storageKey(scope,profile);
  signal.throwIfAborted();
  const obj=await bucket.get(key);
  if(!obj)return notFound();
  if(obj.key!==key||obj.size!==scope.size||obj.httpMetadata?.contentType!==assetMime(scope.kind)||
    await pin(key,obj.version)!==scope.nativeVersion){
    await obj.body?.cancel().catch(()=>{});
    return notFound();
  }
  signal.throwIfAborted();
  return new Response(obj.body,{headers:{'Content-Type':assetMime(scope.kind),'Content-Length':String(scope.size),'Cache-Control':'private, no-store'}});
}
// Needs a separate trusted server-side seal. Does not mark the catalog ready.
export async function putAndVerifyR2(bucket:Pick<R2Bucket,'get'|'put'>,scope:Scope,bytes:Uint8Array,signal:AbortSignal,profile?:"png-v2"){
  if(typeof bucket?.put!=='function'||typeof bucket?.get!=='function')return unavailable();
  const key=storageKey(scope,profile);
  if(bytes.byteLength!==scope.size||await sha256(bytes)!==scope.sha256)return missing();
  signal.throwIfAborted();
  const created=await bucket.put(key,new Uint8Array(bytes),{
    onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:assetMime(scope.kind),cacheControl:'private, no-store'},
  });
  if(!created||created.key!==key)return unavailable();
  const nativeVersion=await pin(key,created.version);
  return await verifyExistingR2(bucket,scope,signal,nativeVersion,profile)??unavailable();
}

// Reconciliation can attest an existing immutable object, but never creates one.
export async function verifyExistingR2(bucket:Pick<R2Bucket,'get'>,scope:Scope,signal:AbortSignal,expectedVersion?:string,profile?:"png-v2"){
  const key=storageKey(scope,profile);
  signal.throwIfAborted();
  const object=await bucket.get(key);
  if(!object){
    signal.throwIfAborted();
    return null;
  }
  let nativeVersion:string;
  try{
    nativeVersion=await pin(key,object.version);
    if(object.key!==key||object.size!==scope.size||object.httpMetadata?.contentType!==assetMime(scope.kind)||
      expectedVersion!==undefined&&nativeVersion!==expectedVersion)return unavailable();
    signal.throwIfAborted();
  }catch(error){
    await object.body?.cancel().catch(()=>{});
    throw error;
  }
  const reader=object.body?.getReader();
  if(!reader)return unavailable();
  const copy=new Uint8Array(scope.size);
  let total=0;
  try{
    for(;;){
      signal.throwIfAborted();
      const {done,value}=await reader.read();
      if(done)break;
      if(total+value.byteLength>copy.byteLength)return unavailable();
      copy.set(value,total);
      total+=value.byteLength;
    }
  } finally {await reader.cancel().catch(()=>{});}
  if(total!==copy.length||await sha256(copy)!==scope.sha256)return unavailable();
  signal.throwIfAborted();
  return Object.freeze({nativeVersion,sha256:scope.sha256,size:scope.size});
}
