import {assetId,assetMime,assetSha256,expectedAssetSha256Header,expectedAssetNativeVersionHeader,expectedAssetObjectVersionHeader,confirmedAssetNativeVersionHeader,confirmedAssetObjectVersionHeader} from '../lib/assets/contract.ts';
import {ownerFixedRepositoryOrigin,ownerFixedRepositoryPath} from '../lib/assets/owner-fixed-repository-contract.mjs';
import {servedFromGatewayCache} from '../lib/assets/gateway-response.mjs';
import {ASSET_BUCKET,assetObjectKey} from '../lib/business/asset-protocol.mjs';
import {BusinessError,deny,sha256} from '../lib/business/protocol.mjs';
import {TARGET} from '../lib/config.ts';
import {getPinnedR2} from '../lib/assets/r2-fixed-transport.ts';
import {readFixedAssetMetadata} from '../lib/assets/fixed-metadata.ts';

const origin='https://users.assets.example.invalid';
const repositoryUrl=ownerFixedRepositoryOrigin+ownerFixedRepositoryPath;
const storageOrigin='https://'+TARGET+'.supabase.co';
const contentPath=/^\/api\/files\/([^/]+)\/content$/;
const noStore={'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store','Cloudflare-CDN-Cache-Control':'no-store',
  'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'};

type Env={
  USERS_PROJECT_REF:string;
  USERS_SUPABASE_URL:string;
  USERS_PUBLISHABLE_KEY:string;
  USERS_OWNER_FIXED_ASSET_REPOSITORY:Pick<Fetcher,'fetch'>;
  USERS_PRIVATE_FILE_BACKEND?: never; // Retired global switch; stale configuration fails closed.
  USERS_PRIVATE_FILE_R2?: Pick<R2Bucket,'get'>;
};

const unavailable=()=>deny('ASSET_UNAVAILABLE',503);
const notFound=()=>deny('ASSET_NOT_AVAILABLE',404);

async function readAtMost(response:Response,limit:number){
  const reader=response.body?.getReader();
  if(!reader)return unavailable();
  const buffer=new Uint8Array(limit);
  let size=0;
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)return buffer.subarray(0,size);
      if(size+value.byteLength>limit)return unavailable();
      buffer.set(value,size);
      size+=value.byteLength;
    }
  }finally{await reader.cancel().catch(()=>{});}
}

async function inspect(response:Response){
  if(response.status===200&&!response.redirected)return;
  await response.body?.cancel();
  if(response.status===401||response.status===403)return deny();
  if(response.status===404)return notFound();
  return unavailable();
}

// Separate service entry point for the private content binding. The repository
// verifies the bearer session and current Owner before and after the storage read.
export async function ownerFixedAsset(request:Request,env:Env,fetchStorage:typeof fetch=fetch,profile?:"png-v2"){
  try{
    const url=new URL(request.url);
    const id=contentPath.exec(url.pathname)?.[1];
    if(url.origin!==origin||url.search||request.method!=='GET'||!assetId(id))return notFound();
    const authorization=request.headers.get('authorization');
    if(request.headers.has('cookie')||!authorization||authorization.length>16384||
      !/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(authorization))return deny();
    const digest=request.headers.get(expectedAssetSha256Header);
    const nativeVersion=request.headers.get(expectedAssetNativeVersionHeader);
    const objectVersion=request.headers.get(expectedAssetObjectVersionHeader);
    const pinned=nativeVersion!==null||objectVersion!==null;
    if(!assetSha256(digest)||pinned&&(!assetId(nativeVersion)||!assetId(objectVersion)))return deny('INVALID_ASSET_REFERENCE',400);
    if(env.USERS_PROJECT_REF!==TARGET||env.USERS_SUPABASE_URL!==storageOrigin||
      env.USERS_PRIVATE_FILE_BACKEND!==undefined||
      !/^sb_publishable_[A-Za-z0-9_-]+$/.test(env.USERS_PUBLISHABLE_KEY)||
      typeof env.USERS_OWNER_FIXED_ASSET_REPOSITORY?.fetch!=='function')return unavailable();
    const signal=AbortSignal.any([request.signal,AbortSignal.timeout(20_000)]);
    const command=JSON.stringify({asset_key:id,expected_sha256:digest});
    const lookup=async()=>{
      signal.throwIfAborted();
      const response=await env.USERS_OWNER_FIXED_ASSET_REPOSITORY.fetch(repositoryUrl,{
        method:'POST',headers:{authorization,'Content-Type':'application/json'},
        body:command,redirect:'manual',signal,
      });
      await inspect(response);
      if(response.headers.get('content-type')?.split(';')[0]!=='application/json'){
        await response.body?.cancel();
        return unavailable();
      }
      try{
        return readFixedAssetMetadata(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readAtMost(response,2048))),id,digest,profile);
      }catch{return unavailable();}
    };

    const selected=await lookup();
    if(pinned&&(selected.nativeVersion!==nativeVersion||selected.objectVersion!==objectVersion))return notFound();
    const mime=assetMime(selected.kind);
    const key=assetObjectKey({site_id:selected.siteId,asset_id:id,object_version:selected.objectVersion,mime_type:mime});
    let response:Response;
    if(selected.backend==='r2'){
      if(!env.USERS_PRIVATE_FILE_R2)return unavailable();
      response=await getPinnedR2(env.USERS_PRIVATE_FILE_R2,{...selected,assetId:id,sha256:digest},signal,profile);
    }else {
      const target=new URL('/storage/v1/object/'+ASSET_BUCKET+'/'+key,storageOrigin);
      target.searchParams.set('versionId',selected.nativeVersion);
      signal.throwIfAborted();
      response=await fetchStorage(target.href,{method:'GET',redirect:'manual',cache:'no-store',signal,
        headers:{authorization,apikey:env.USERS_PUBLISHABLE_KEY,'Cache-Control':'no-store'}});
    }
    if(servedFromGatewayCache(response.headers)){
      await response.body?.cancel().catch(()=>{});
      return unavailable();
    }
    await inspect(response);
    const length=response.headers.get('content-length');
    if(response.headers.get('content-type')!==mime||(length!==null&&length!==String(selected.size))){
      await response.body?.cancel();
      return notFound();
    }
    const bytes=await readAtMost(response,selected.size);
    if(bytes.byteLength!==selected.size||await sha256(bytes)!==digest)return notFound();
    const current=await lookup();
    if(JSON.stringify(current)!==JSON.stringify(selected))return notFound();
    signal.throwIfAborted();
    const headers=new Headers({...noStore,'Content-Type':mime,'x-asset-sha256':digest});
    if(pinned){
      headers.set(confirmedAssetNativeVersionHeader,current.nativeVersion);
      headers.set(confirmedAssetObjectVersionHeader,current.objectVersion);
    }
    return new Response(bytes,{headers});
  }catch(error){
    const known=error instanceof BusinessError;
    return Response.json({code:known?error.code:'ASSET_UNAVAILABLE'},{status:known?error.status:503,headers:noStore});
  }
}

export default {
  fetch(request:Request,env:Env){return ownerFixedAsset(request,env);},
};
