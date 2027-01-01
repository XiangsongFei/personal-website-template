import {personalGallery} from './gallery-pilots.mjs';
import {derivePersonal} from './private-derivatives.mjs';
import {imageService,mediaEvent,configuredMedia} from './image-events';
import {bindV41R2Upload} from './v41-r2-session.ts';
import {managedOrigin,managedTransport} from '../site/managed-product.ts';
import {accountFiles,ordinaryPair,pilotSelected} from '../site/private-owner';
import {ownerFixedAsset} from '../../worker/owner-fixed-assets.ts';
import {createSession} from '../auth/session';
import {businessBinding,createBusinessBinding} from '../business/binding.mjs';
import {createS36RpcTransport} from '../business/s36-rpc-transport.mjs';
import {withCredential} from '../business/identity.mjs';
import {BusinessError,deny,sha256} from '../business/protocol.mjs';
import {TARGET,type UsersEnv} from '../config';
import {workspaceScopeHeader} from '../editor/introduction-dto';
import {authorizeDraft,readDraftCommand} from '../site/introduction-server';
import {draftMetadataEnabled} from '../site/draft-metadata-server';
import {productText} from '../site/product-text.ts';
import {
  assetId,assetKind,assetLimit,assetMime,assetReconcileHeader,assetSha256,expectedAssetSha256Header,filename,filesPath,
  expectedAssetNativeVersionHeader,expectedAssetObjectVersionHeader,confirmedAssetNativeVersionHeader,confirmedAssetObjectVersionHeader,
  isPdf,parseCatalog,parseReceipt,pdfLimit,referenceCommand,
} from './contract';
import {ownerCatalogOrigin,ownerCatalogResponseLimit,ownerCatalogRoutine,readOwnerCatalogCall,readOwnerCatalogReply}
  from './owner-catalog-contract';
import {ownerReferenceOrigin,ownerReferenceRoutine,readOwnerReferenceCall,readOwnerReferenceReceipt,readOwnerReferenceStatus,
  type OwnerReferenceCall} from './owner-reference-contract';

import {fileHistoryRequest,fileHistoryResponseLimit,resolveFileHistory} from './owner-file-history.ts';
import {boundedBytes} from './bounded-body';
import {ownerUploadCapabilitiesPath,ownerUploadOrigin,readOwnerUploadCapabilities} from './owner-upload-contract';

const adapterOrigin='https://users.assets.example.invalid';
const assetHeaders={'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store','Cloudflare-CDN-Cache-Control':'no-store',
  'Cross-Origin-Resource-Policy':'same-origin','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',Vary:'Cookie'};

export function assetsEnabled(env:UsersEnv){
  return env.USERS_MODE==='isolated'&&env.USERS_PRIVATE_ASSETS_MODE==='candidate'&&
    typeof env.USERS_PRIVATE_ASSETS?.fetch==='function';
}
const nativeOwnerFileMode='v41-native-r2-v1';

function fileHistoryModeEnabled(env:UsersEnv){
  if(env.USERS_J5_METADATA_MODE==='managed-history-v1')
    return env.USERS_OWNER_DRAFT_METADATA_RPC===undefined&&env.USERS_J5_METADATA_RPC===undefined;
  return draftMetadataEnabled(env);
}

// Only deployment configuration may opt the existing private pilot into
// larger objects. Read-only rollout keeps uploads at the legacy limit.
function photoProfile(env:UsersEnv,write=false){
  if(!pilotSelected(env)||!ordinaryPair(env)||env.ECV_FILE_WORKSPACE!=='private-pilot-v1')return;
  // Retained V2 pins must still be readable after stopping new V2 uploads.
  if(!write||env.ECV_FILE_PHOTO_MODE==='png-v2')return 'png-v2' as const;
}
function managedOwnerFileChannel(env:UsersEnv){
  if(env.USERS_OWNER_FILE_MANAGED_MODE!==nativeOwnerFileMode||
    typeof env.USERS_PRIVATE_FILE_R2?.get!=='function'||typeof env.USERS_PRIVATE_FILE_R2?.put!=='function'||
    [env.USERS_PRIVATE_ASSETS,env.USERS_PRIVATE_ASSET_CONTENT,env.USERS_OWNER_FILE_CATALOG_RPC,
     env.USERS_OWNER_FILE_REFERENCE_RPC,env.USERS_OWNER_FILE_UPLOAD,env.USERS_OWNER_FILE_UPLOAD_MODE]
      .some(binding=>binding!==undefined))return;
  return productText(env,{profile:photoProfile(env),ownerFiles:true,ownerFileHistory:fileHistoryModeEnabled(env)});
}

function nativeOwnerFilesEnabled(env:UsersEnv){
  return !!managedOwnerFileChannel(env);
}

export function ownerCatalogEnabled(env:UsersEnv){
  if(env.USERS_OWNER_FILE_MANAGED_MODE!==undefined)return nativeOwnerFilesEnabled(env);
  return env.USERS_MODE==='production'&&env.USERS_PROJECT_REF===TARGET&&env.USERS_OWNER_FILE_CATALOG_MODE==='owner-read-v1'&&
    env.USERS_PRIVATE_ASSET_CONTENT_MODE==='owner-version'&&typeof env.USERS_PRIVATE_ASSET_CONTENT?.fetch==='function'&&
    typeof env.USERS_OWNER_FILE_CATALOG_RPC?.fetch==='function';
}

export function ownerUploadEnabled(env:UsersEnv){
  if(nativeOwnerFilesEnabled(env))return ownerCatalogEnabled(env);
  return env.USERS_OWNER_FILE_MANAGED_MODE===undefined&&ownerCatalogEnabled(env)&&env.USERS_OWNER_FILE_UPLOAD_MODE==='native-v1'&&
    typeof env.USERS_OWNER_FILE_UPLOAD?.fetch==='function';
}

async function ownerUploadCapabilities(env:UsersEnv,auth:Awaited<ReturnType<typeof authorizeDraft>>){
  if(!ownerUploadEnabled(env))return;
  try{
    const native=nativeOwnerFilesEnabled(env)?await nativeUpload(env,auth,AbortSignal.timeout(5000)):undefined;
    const response=await withCredential(auth.handle,(token:string)=>(native??env.USERS_OWNER_FILE_UPLOAD!).fetch(
      ownerUploadOrigin+ownerUploadCapabilitiesPath,{method:'GET',redirect:'manual',signal:AbortSignal.timeout(5000),
        headers:{authorization:'Bearer '+token,'cache-control':'no-store'}}));
    if(response.status!==200||response.redirected){
      await response.body?.cancel();
      return;
    }
    const bytes=await boundedBytes(response.body,1024);
    return readOwnerUploadCapabilities(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));
  }catch{return;}
}

export function ownerReferenceEnabled(env:UsersEnv){
  if(nativeOwnerFilesEnabled(env))return ownerCatalogEnabled(env);
  return ownerCatalogEnabled(env)&&env.USERS_OWNER_FILE_REFERENCE_MODE==='owner-v1'&&
    typeof env.USERS_OWNER_FILE_REFERENCE_RPC?.fetch==='function';
}

function callOwnerReference(env:UsersEnv,auth:Awaited<ReturnType<typeof authorizeDraft>>,call:OwnerReferenceCall){
  const managed=managedOwnerFileChannel(env), endpoint=managed?.endpoint??ownerReferenceOrigin;
  const settings={project:auth.project,authIssuer:auth.authIssuer,privateOrigin:endpoint,
    registrarHost:new URL(endpoint).hostname,testOnly:false};
  const rpc=createS36RpcTransport({scope:businessBinding(createBusinessBinding(settings)),enabled:ownerReferenceEnabled(env),
    endpoint,project:auth.project,identity:auth.identity,mtls:managed?.mtls??env.USERS_OWNER_FILE_REFERENCE_RPC,
    knownNotFound:true,timeoutMs:5000,rpcResponseLimit:()=>call.action==='history'?fileHistoryResponseLimit:1024,checkRpc(name:string,input:unknown){
      if(name!==ownerReferenceRoutine)return deny('INVALID_INPUT',400);
      readOwnerReferenceCall(input);
    }});
  return rpc(auth.handle,ownerReferenceRoutine,call);
}

export function readCurrentOwnerCatalog(env:UsersEnv,auth:Awaited<ReturnType<typeof authorizeDraft>>){
  const managed=managedOwnerFileChannel(env), endpoint=managed?.endpoint??ownerCatalogOrigin;
  const settings={project:auth.project,authIssuer:auth.authIssuer,privateOrigin:endpoint,
    registrarHost:new URL(endpoint).hostname,testOnly:false};
  const rpc=createS36RpcTransport({scope:businessBinding(createBusinessBinding(settings)),enabled:true,
    endpoint,project:auth.project,identity:auth.identity,mtls:managed?.mtls??env.USERS_OWNER_FILE_CATALOG_RPC,
    timeoutMs:5000,rpcResponseLimit:()=>ownerCatalogResponseLimit,checkRpc(name:string,input:unknown){
      if(name!==ownerCatalogRoutine)return deny('INVALID_INPUT',400);
      readOwnerCatalogCall(input);
    }});
  return rpc(auth.handle,ownerCatalogRoutine,{}).then((row:unknown)=>readOwnerCatalogReply(row,photoProfile(env)));
}
async function checkOwnerUploadAdmission(env:UsersEnv,auth:Awaited<ReturnType<typeof authorizeDraft>>,kind:Parameters<typeof assetMime>[0]){
  const [catalog,capabilities]=await Promise.all([readCurrentOwnerCatalog(env,auth),ownerUploadCapabilities(env,auth)]);
  if(!capabilities||capabilities.siteId!==catalog.siteId||
    !(assetMime(kind)==='image/png'?capabilities.png:capabilities.pdf))return deny('ASSET_UNAVAILABLE',503);
  return catalog.capabilities.legacyWriteOnly===false&&photoProfile(env,true)==='png-v2';
}

// Owner-only: the client cannot supply a site, file directory, or publication receipt.
export async function imageConsentAPI(request:Request,env:UsersEnv){
  const url=new URL(request.url),write=request.method==='POST';
  const headers=new Headers(assetHeaders);
  try{
    if(!configuredMedia(env)||!ordinaryPair(env)||!ownerReferenceEnabled(env)||url.origin!==env.USERS_APP_ORIGIN||
      url.pathname!=='/api/image-consent'||(!write&&request.method!=='GET'))return deny('NOT_FOUND',404);
    if(request.headers.get('sec-fetch-site')==='cross-site'||(write&&request.headers.get('origin')!==url.origin))
      return deny('BUSINESS_DENIED',403);
    if(write?(url.search||request.headers.get('content-type')!=='application/json'):
      ([...url.searchParams].length!==1||!url.searchParams.has('slot')))return deny('INVALID_INPUT',400);
    const auth=await authorizeDraft(env,createSession(env,request.headers.get('cookie')??'','account',{allowRefresh:false}));
    if(!await accountFiles(env,auth.uid))return deny('NOT_FOUND',404);
    if(request.headers.get(workspaceScopeHeader)!==auth.scope)return deny('WORKSPACE_CHANGED',409);
    const command=write?await readDraftCommand(request,512):{slot:url.searchParams.get('slot')};
    if(command instanceof Response)return command;
    const reissue=write&&command&&typeof command==='object'&&Object.hasOwn(command,'reissue')?(command as {reissue:unknown}).reissue:undefined;
    if(!command||typeof command!=='object'||Array.isArray(command)||
      (write&&(Object.keys(command).sort().join(',')!==(reissue===undefined?'asset,grant,slot':'asset,grant,reissue,slot')||typeof command.grant!=='boolean'))||
      (reissue!==undefined&&(!assetId(reissue)||command.grant!==true)))
      return deny('INVALID_INPUT',400);
    const {slot,asset,grant}=command;
    if(typeof slot!=='string'||!(slot==='avatar'||(slot.startsWith('project:')&&assetId(slot.slice(8)))))
      return deny('INVALID_INPUT',400);
    const catalog=await readCurrentOwnerCatalog(env,auth);
    const service=imageService(env,catalog.siteId);
    if(!service)return deny('NOT_FOUND',404);
    if(reissue!==undefined){
      const target=env as UsersEnv&{ECV_MEDIA_TRANSFER?:string;ECV_MEDIA_PILOT_SITE?:string;ECV_GALLERY_REISSUE?:string};
      if(target.ECV_MEDIA_TRANSFER!=='synthetic-v1'||target.ECV_MEDIA_PILOT_SITE!==catalog.siteId||!target.ECV_GALLERY_REISSUE)
        return deny('NOT_FOUND',404);
    }
    if(slot!=='avatar'&&!catalog.projectIds.includes(slot.slice(8)))return deny('NOT_FOUND',404);
    const current=catalog.references[slot]??null;
    if(write&&(current!==asset||(grant&&!current)))return deny('WORKSPACE_CHANGED',409);
    // Only the approved owner service receives these bytes, on explicit
    // per-slot consent. Never send the browser session or a private URL.
    let projection;
    const profile=personalGallery(env,catalog.siteId);
    if(profile&&profile.ownerDigest!==await sha256(new TextEncoder().encode('file-pilot-v1:'+auth.uid)))
      return deny('NOT_FOUND',404);
    if(write&&grant===true&&current&&(env as UsersEnv&{ECV_MEDIA_TRANSFER?:string}).ECV_MEDIA_TRANSFER==='derive-v1'){
      const file=catalog.files.find(f=>f.id===current&&f.state==='ready'&&f.kind===(slot==='avatar'?'avatar':'image'));
      if(!file)return deny('ASSET_UNAVAILABLE',503);
      const src=await nativeRead(env,auth,file.id,file.sha256,null,null,AbortSignal.timeout(6000));
      if(src.status!==200||src.headers.get('content-type')!=='image/png')return deny('ASSET_UNAVAILABLE',503);
      const bytes=new Uint8Array(await src.arrayBuffer());
      if(bytes.length!==file.size||await sha256(bytes)!==file.sha256)return deny('ASSET_UNAVAILABLE',503);
      let encoded='';
      for(let at=0;at<bytes.length;at+=12288)encoded+=btoa(String.fromCharCode(...bytes.subarray(at,at+12288)));
      projection={sha256:file.sha256,size:file.size,encoded};
    }
    if(write&&grant===true&&current&&(profile||(env as UsersEnv&{ECV_MEDIA_TRANSFER?:string}).ECV_MEDIA_TRANSFER==='synthetic-v1')){
      const file=catalog.files.find(f=>f.id===current&&f.state==='ready'&&f.kind===(slot==='avatar'?'avatar':'image'));
      if(!file)return deny('ASSET_UNAVAILABLE',503);
      const src=await nativeRead(env,auth,file.id,file.sha256,null,null,AbortSignal.timeout(6000));
      if(src.status!==200||src.headers.get('content-type')!=='image/png')return deny('ASSET_UNAVAILABLE',503);
      const bytes=await src.arrayBuffer();
      if(bytes.byteLength!==file.size||await sha256(new Uint8Array(bytes))!==file.sha256)return deny('ASSET_UNAVAILABLE',503);
      projection=profile?await derivePersonal(env.USERS_PRIVATE_FILE_R2,profile,file.kind,new Uint8Array(bytes),file.sha256)
        :{sha256:file.sha256,size:file.size};
    }
    const result=await service.fetch('https://media.internal/owner-choice',{method:'POST',redirect:'manual',
      signal:AbortSignal.timeout(4000),headers:{'Content-Type':'application/json'},
      body:JSON.stringify({site:catalog.siteId,revision:catalog.revision,slot,current,decision:write?grant:null,projection,reissue})});
    if(result.status!==200)return deny('ASSET_UNAVAILABLE',503);
    const value=await result.json<{granted?:string;visible?:string;reissue?:string}>();
    if(!value||typeof value!=='object'||Array.isArray(value)||
      (value.granted!==undefined&&value.granted!==current)||(value.visible!==undefined&&!assetId(value.visible)))
      return deny('ASSET_UNAVAILABLE',503);
    headers.set(workspaceScopeHeader,auth.scope);
    if(value.reissue!==undefined&&!assetId(value.reissue))return deny('ASSET_UNAVAILABLE',503);
    if(reissue!==undefined&&value.visible!==current)return deny('ASSET_UNAVAILABLE',503);
    return Response.json({granted:value.granted,visible:value.visible,reissue:value.reissue},{headers});
  }catch(error){
    return Response.json({code:error instanceof BusinessError?error.code:'ASSET_UNAVAILABLE'},
      {status:error instanceof BusinessError?error.status:503,headers});
  }
}

export async function ownerCatalogAPI(request:Request,env:UsersEnv){
  const headers=new Headers(assetHeaders);
  try{
    const url=new URL(request.url);
    if(!ownerCatalogEnabled(env)||url.origin!==env.USERS_APP_ORIGIN||url.pathname!==filesPath||url.search||request.method!=='GET')
      return deny('NOT_FOUND',404);
    if(request.headers.get('sec-fetch-site')==='cross-site')return deny('BUSINESS_DENIED',403);
    const auth=await authorizeDraft(env,createSession(env,request.headers.get('cookie')??'','account',{allowRefresh:false}));
    if(!await accountFiles(env,auth.uid))return deny('NOT_FOUND',404);
    if(request.headers.get(workspaceScopeHeader)!==auth.scope)return deny('WORKSPACE_CHANGED',409);
    const reference=ownerReferenceEnabled(env)?callOwnerReference(env,auth,{action:'status',args:{}})
      .then(value=>readOwnerReferenceStatus(value).enabled).catch(()=>false):false;
    const upload=ownerUploadCapabilities(env,auth);
    const catalog=await readCurrentOwnerCatalog(env,auth);
    catalog.capabilities.reference=await reference;
    if(ordinaryPair(env)&&imageService(env,catalog.siteId)&&catalog.capabilities.reference)catalog.capabilities.imageConsent=true;
    const uploadCaps=await upload;
    if(uploadCaps?.siteId===catalog.siteId){
      catalog.capabilities.png=uploadCaps.png;
      catalog.capabilities.pdf=uploadCaps.pdf;
    }
    headers.set(workspaceScopeHeader,auth.scope);
    if(pilotSelected(env)){
      // File pilot alone conveys no PDF library or publication rights. The original
      // browser print flow uses saved text, independently of the file API.
      catalog.capabilities={...catalog.capabilities,pngOnly:true,pdf:false};
      if(photoProfile(env)&&(!photoProfile(env,true)||catalog.capabilities.legacyWriteOnly!==false)){
        if(catalog.files.some(file=>file.size>assetLimit(file.kind)))catalog.capabilities.legacyWriteOnly=true;
        else delete catalog.capabilities.photoProfile;
      }
      catalog.files=catalog.files.filter(file=>!isPdf(file.kind));
      delete catalog.references['pdf-zh'];
      delete catalog.references['pdf-en'];
    }
    return Response.json(catalog,{headers});
  }catch(error){
    return Response.json({code:error instanceof BusinessError?error.code:'ASSET_UNAVAILABLE'},
      {status:error instanceof BusinessError?error.status:503,headers});
  }
}

export function ownerReferenceRoute(path:string,method:string){
  if(path===filesPath+'/reference'&&method==='POST')return {action:'reference' as const};
  const prefix=filesPath+'/operations/';
  const id=path.startsWith(prefix)?path.slice(prefix.length):undefined;
  if(method==='GET'&&assetId(id))return {action:'receipt' as const,requestId:id};
}

export async function ownerReferenceAPI(request:Request,env:UsersEnv){
  const headers=new Headers(assetHeaders);
  const url=new URL(request.url);
  const route=ownerReferenceRoute(url.pathname,request.method);
  let writingRequest:string|undefined;
  try{
    if(!ownerReferenceEnabled(env)||!route||url.search||url.origin!==env.USERS_APP_ORIGIN)return deny('NOT_FOUND',404);
    if(request.headers.get('sec-fetch-site')==='cross-site'||route.action==='reference'&&request.headers.get('origin')!==url.origin)
      return deny('BUSINESS_DENIED',403);
    const auth=await authorizeDraft(env,createSession(env,request.headers.get('cookie')??'','account',{allowRefresh:false}));
    if(!await accountFiles(env,auth.uid))return deny('NOT_FOUND',404);
    if(request.headers.get(workspaceScopeHeader)!==auth.scope)return deny('WORKSPACE_CHANGED',409);
    headers.set(workspaceScopeHeader,auth.scope);
    let call:OwnerReferenceCall;
    if(route.action==='reference'){
      if(request.headers.get('content-type')!=='application/json')return deny('INVALID_INPUT',400);
      const args=referenceCommand(await readDraftCommand(request,2048));
      if(!args)return deny('INVALID_INPUT',400);
      if(pilotSelected(env)&&args.slot!=='avatar'&&!args.slot.startsWith('project:'))return deny('NOT_FOUND',404);
      call={action:'reference',args};
      writingRequest=args.requestId;
      if(configuredMedia(env)&&(args.slot==='avatar'||args.slot.startsWith('project:'))){
        const catalog=await readCurrentOwnerCatalog(env,auth);
        if(imageService(env,catalog.siteId)&&catalog.revision===args.expectedRevision&&catalog.references[args.slot]!==args.assetId)
          await mediaEvent(env,'reference',{site:catalog.siteId,slot:args.slot,current:args.assetId,revision:catalog.revision});
      }
    }else{
      call={action:'receipt',args:{requestId:route.requestId}};
    }
    const row=readOwnerReferenceReceipt(await callOwnerReference(env,auth,call),call.args.requestId);
    if(route.action==='receipt'&&row.state==='unknown'&&ownerUploadEnabled(env))return privateAssetsAPI(request,env);
    return Response.json(row,{headers});
  }catch(error){
    const code=error instanceof BusinessError?error.code:'ASSET_UNAVAILABLE';
    const status=error instanceof BusinessError?error.status:503;
    if(writingRequest&&status>=500&&code!=='NOT_CONFIGURED')return Response.json({state:'unknown',requestId:writingRequest},{status:503,headers});
    return Response.json({code:code==='REQUEST_CONFLICT'?'ASSET_CONFLICT':code==='NOT_FOUND'?'ASSET_NOT_AVAILABLE':code},
      {status,headers});
  }
}

export function ownerFileHistoryEnabled(env:UsersEnv){
  return nativeOwnerFilesEnabled(env)&&fileHistoryModeEnabled(env);
}

export async function ownerFileHistoryAPI(request:Request,env:UsersEnv){
  const headers=new Headers(assetHeaders);
  try{
    const url=new URL(request.url),revision=fileHistoryRequest(url.pathname);
    if(!ownerFileHistoryEnabled(env)||!ownerReferenceEnabled(env)||revision===undefined||url.search||
      request.method!=='GET'||url.origin!==env.USERS_APP_ORIGIN)return deny('NOT_FOUND',404);
    if(request.headers.get('sec-fetch-site')==='cross-site')return deny('BUSINESS_DENIED',403);
    const auth=await authorizeDraft(env,createSession(env,request.headers.get('cookie')??'','account',{allowRefresh:false}));
    if(!await accountFiles(env,auth.uid))return deny('NOT_FOUND',404);
    if(request.headers.get(workspaceScopeHeader)!==auth.scope)return deny('WORKSPACE_CHANGED',409);
    const history=await resolveFileHistory(revision,()=>readCurrentOwnerCatalog(env,auth),
      exactRevision=>callOwnerReference(env,auth,{action:'history',args:{revision:exactRevision}}));
    const {files,...basis}=history;
    // Echo only this session's confirmed scope, never a provider response or storage key.
    headers.set(workspaceScopeHeader,auth.scope);
    return Response.json({...basis,files},{headers});
  }catch(error){
    return Response.json({code:error instanceof BusinessError?error.code:'ASSET_UNAVAILABLE'},
      {status:error instanceof BusinessError?error.status:503,headers});
  }
}

function isContentRead(path:string,method:string){
  const [id,action,...extra]=path.slice(filesPath.length+1).split('/');
  return method==='GET'&&path.startsWith(filesPath+'/')&&extra.length===0&&action==='content'&&assetId(id);
}

export function privateAssetAdapter(env:UsersEnv,path:string,method:string){
  if(env.USERS_OWNER_FILE_MANAGED_MODE!==undefined||path!==filesPath&&!path.startsWith(filesPath+'/'))return;
  // The content service authorizes this specific read. Catalogs, uploads, and
  // operation receipts still require the separate full asset binding.
  if(isContentRead(path,method)&&typeof env.USERS_PRIVATE_ASSET_CONTENT?.fetch==='function'&&
    (env.USERS_MODE==='isolated'||(env.USERS_MODE==='production'&&env.USERS_PRIVATE_ASSET_CONTENT_MODE==='owner-version')))
    return env.USERS_PRIVATE_ASSET_CONTENT;
  if(ownerUploadEnabled(env)&&(path===filesPath+'/upload'&&method==='POST'||ownerReferenceRoute(path,method)?.action==='receipt'))
    return env.USERS_OWNER_FILE_UPLOAD;
  if(assetsEnabled(env))return env.USERS_PRIVATE_ASSETS;
}

export function nativeFileRoute(env:UsersEnv,path:string,method:string){
  return nativeOwnerFilesEnabled(env)&&ownerCatalogEnabled(env)&&
    (isContentRead(path,method)||(path===filesPath+'/upload'&&method==='POST')||
     ownerReferenceRoute(path,method)?.action==='receipt'||!!reconcileRequestId(path,method));
}
function reconcileRequestId(path:string,method:string){
  if(method!=='POST'||!path.startsWith(filesPath+'/operations/'))return;
  const [id,action,...extra]=path.slice((filesPath+'/operations/').length).split('/');
  if(assetId(id)&&action==='reconcile'&&!extra.length)return id;
}
function nativeUpload(env:UsersEnv,auth:Awaited<ReturnType<typeof authorizeDraft>>,signal:AbortSignal){
  return bindV41R2Upload({auth,signal,profile:photoProfile(env),publishable:env.USERS_PUBLISHABLE_KEY!,
   signingSecret:env.USERS_PRODUCT_RPC_SECRET!,bucket:env.USERS_PRIVATE_FILE_R2!});
}
async function nativeRead(env:UsersEnv,auth:Awaited<ReturnType<typeof authorizeDraft>>,id:string,digest:string,
                       nativeVersion:string|null,objectVersion:string|null,signal:AbortSignal){
  const publishable=env.USERS_PUBLISHABLE_KEY!;
  const rpc=managedTransport(publishable,env.USERS_PRODUCT_RPC_SECRET!,{fileIngress:true,profile:photoProfile(env),ownerFileHistory:ownerFileHistoryEnabled(env)});
  return withCredential(auth.handle,(token:string)=>{
    const headers=new Headers({authorization:'Bearer '+token,[expectedAssetSha256Header]:digest});
    if(nativeVersion&&objectVersion){
      headers.set(expectedAssetNativeVersionHeader,nativeVersion);
      headers.set(expectedAssetObjectVersionHeader,objectVersion);
    }
    return ownerFixedAsset(new Request(adapterOrigin+filesPath+'/'+id+'/content',{headers,signal}),{
      USERS_PROJECT_REF:auth.project,USERS_SUPABASE_URL:managedOrigin,USERS_PUBLISHABLE_KEY:publishable,
      USERS_OWNER_FIXED_ASSET_REPOSITORY:{fetch:(_input,init)=>rpc.fetch(managedOrigin+'/rpc/owner_fixed_asset',{
        method:'POST',redirect:'manual',signal:AbortSignal.any([signal,init?.signal??signal]),
        headers:{authorization:'Bearer '+token,'content-type':'application/json'},
        body:JSON.stringify({assetId:id,sha256:digest,...(nativeVersion&&objectVersion?{nativeVersion,objectVersion}:{})}),
      })},
      USERS_PRIVATE_FILE_R2:env.USERS_PRIVATE_FILE_R2!,
    },async()=>deny('ASSET_NOT_AVAILABLE',404),photoProfile(env));
  });

}
export async function privateAssetsAPI(request:Request,env:UsersEnv){
  const headers=new Headers(assetHeaders);
  const url=new URL(request.url);
  const suffix=url.pathname.slice(filesPath.length);
  const parts=suffix.split('/').slice(1);
  const content=isContentRead(url.pathname,request.method);
  const lookup=request.method==='GET'&&parts.length===2&&parts[0]==='operations'&&assetId(parts[1]);
  const list=request.method==='GET'&&suffix==='';
  const upload=request.method==='POST'&&suffix==='/upload';
  const reference=request.method==='POST'&&suffix==='/reference';
  const reconcile=reconcileRequestId(url.pathname,request.method);
  let writing=false;
  let requestId:string|undefined;
  try{
    const adapter=privateAssetAdapter(env,url.pathname,request.method);
    const native=nativeFileRoute(env,url.pathname,request.method);
    if((!adapter&&!native)||url.origin!==env.USERS_APP_ORIGIN||url.search||
      !(list||content||lookup||upload||reference||reconcile&&native))
      return deny('NOT_FOUND',404);
    if(request.headers.get('sec-fetch-site')==='cross-site'||((upload||reference||reconcile)&&request.headers.get('origin')!==url.origin))
      return deny('BUSINESS_DENIED',403);
    const expected=content?request.headers.get(expectedAssetSha256Header):null;
    if(content&&(expected!==null||native||env.USERS_MODE==='production')&&!assetSha256(expected))
      return deny('INVALID_CONTENT',400);
    const nativeVersion=content?request.headers.get(expectedAssetNativeVersionHeader):null;
    const objectVersion=content?request.headers.get(expectedAssetObjectVersionHeader):null;
    const pinned=nativeVersion!==null||objectVersion!==null;
    if(pinned&&(!assetId(nativeVersion)||!assetId(objectVersion)||!assetSha256(expected)))return deny('INVALID_CONTENT',400);
    // A cached history pin still needs J5. Standard Owner reads carry no version pin.
    if(native&&pinned&&!ownerFileHistoryEnabled(env))return deny('NOT_FOUND',404);
    const auth=await authorizeDraft(env,createSession(env,request.headers.get('cookie')??'','account',{allowRefresh:false}));
    if(!await accountFiles(env,auth.uid))return deny('NOT_FOUND',404);
    if(request.headers.get(workspaceScopeHeader)!==auth.scope)return deny('WORKSPACE_CHANGED',409);
    headers.set(workspaceScopeHeader,auth.scope);
    if(reconcile){
      // All authority and identifiers come from the verified session and URL.
      // A caller cannot supply storage metadata in a request body.
      void request.body?.cancel().catch(()=>{});
      writing=true;
      requestId=reconcile;
      const signal=AbortSignal.any([request.signal,AbortSignal.timeout(15_000)]);
      const bound=await nativeUpload(env,auth,signal);
      return Response.json(await bound.reconcile(reconcile,signal),{headers});
    }
    const forwarded=new Headers({'Cache-Control':'no-store'});
    if(expected)forwarded.set(expectedAssetSha256Header,expected);
    if(nativeVersion&&objectVersion){
      forwarded.set(expectedAssetNativeVersionHeader,nativeVersion);
      forwarded.set(expectedAssetObjectVersionHeader,objectVersion);
    }
    let body:ArrayBuffer|string|undefined;
    if(upload){
      const kind=request.headers.get('x-asset-kind');
      const key=request.headers.get('x-request-id');
      let name;
      try{name=filename(decodeURIComponent(request.headers.get('x-asset-name')??''));}catch{/* malformed filename */}
      if(!assetKind(kind)||!assetId(key)||!name||request.headers.get('content-type')!==assetMime(kind))
        return deny('INVALID_CONTENT',400);
      if(pilotSelected(env)&&isPdf(kind))return deny('NOT_FOUND',404);
      // Native file names are shown to the owner on download. A supplied
      // extension must match the type before reserving an object. The upload
      // service still validates the actual bytes independently.
      if(native&&name.includes('.')&&!name.toLowerCase().endsWith(assetMime(kind)==='image/png'?'.png':'.pdf'))
        return deny('INVALID_CONTENT',400);
      let hd=false;
      if(native||env.USERS_MODE==='production'){
        hd=await checkOwnerUploadAdmission(env,auth,kind);
        request.signal.throwIfAborted();
      }
      const bytes=await boundedBytes(request.body,assetLimit(kind,hd?'png-v2':undefined));
      requestId=key;
      body=bytes.buffer;
      forwarded.set('content-type',assetMime(kind));
      forwarded.set('x-asset-kind',kind);
      forwarded.set('x-asset-name',encodeURIComponent(name));
      forwarded.set('x-request-id',key);
    }else if(reference){
      if(request.headers.get('content-type')!=='application/json')return deny('INVALID_INPUT',400);
      const command=referenceCommand(await readDraftCommand(request,2048));
      if(!command)return deny('INVALID_INPUT',400);
      if(pilotSelected(env)&&command.slot!=='avatar'&&!command.slot.startsWith('project:'))return deny('NOT_FOUND',404);
      requestId=command.requestId;
      body=JSON.stringify(command);
      forwarded.set('content-type','application/json');
    }else if(lookup){
      requestId=parts[1];
    }
    writing=upload||reference;
    const timeout=AbortSignal.timeout(30_000);
    const signal=AbortSignal.any([request.signal,timeout]);
    const destination=native&&!content?await nativeUpload(env,auth,signal):adapter;
    const upstream=native&&content?await nativeRead(env,auth,parts[0],expected!,nativeVersion,objectVersion,signal):await withCredential(auth.handle,(token:string)=>{
      forwarded.set('authorization','Bearer '+token);
      const origin=(native||env.USERS_MODE==='production')&&(upload||lookup)?ownerUploadOrigin:adapterOrigin;
      return destination!.fetch(origin+url.pathname,{
        method:request.method,body,headers:forwarded,redirect:'manual',
        signal:content||upload?AbortSignal.any([request.signal,timeout]):timeout,
      });
    });
    if(content&&pilotSelected(env)&&upstream.ok&&upstream.headers.get('content-type')!=='image/png'){
      await upstream.body?.cancel();
      return deny('NOT_FOUND',404);
    }
    if(upstream.redirected||upstream.status>=300&&upstream.status<400){
      await upstream.body?.cancel();
      return deny(writing?'COMMIT_UNKNOWN':'ASSET_UNAVAILABLE',503);
    }
    if(!upstream.ok){
      await upstream.body?.cancel();
      if(upstream.status===403||upstream.status===401)return deny('BUSINESS_DENIED',403);
      if(upstream.status===404)return deny('ASSET_NOT_AVAILABLE',404);
      if(upstream.status===409)return deny('ASSET_CONFLICT',409);
      if(upstream.status===400||upstream.status===413)return deny('INVALID_CONTENT',upstream.status);
      return deny(writing?'COMMIT_UNKNOWN':'ASSET_UNAVAILABLE',503);
    }
    if(content){
      const mime=upstream.headers.get('content-type');
      const digest=upstream.headers.get('x-asset-sha256');
      if(upstream.status!==200||(mime!=='image/png'&&mime!=='application/pdf')||
        !assetSha256(digest)||(expected!==null&&digest!==expected)||
        (pinned&&(upstream.headers.get(confirmedAssetNativeVersionHeader)!==nativeVersion||
          upstream.headers.get(confirmedAssetObjectVersionHeader)!==objectVersion))){
        await upstream.body?.cancel();
        return deny('ASSET_NOT_AVAILABLE',404);
      }
      const bytes=await boundedBytes(upstream.body,mime==='image/png'?assetLimit('image',photoProfile(env)):pdfLimit);
      if(await sha256(bytes)!==digest)return deny('ASSET_NOT_AVAILABLE',404);
      if(nativeVersion&&objectVersion){
        headers.set(confirmedAssetNativeVersionHeader,nativeVersion);
        headers.set(confirmedAssetObjectVersionHeader,objectVersion);
      }
      headers.set('Content-Type',mime);
      if(mime==='application/pdf'){
        headers.set('Content-Disposition','attachment; filename="resume.pdf"');
        headers.set('Content-Security-Policy',"sandbox; default-src 'none'");
      }
      return new Response(bytes,{headers});
    }
    const reply:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await boundedBytes(upstream.body,96*1024)));
    const value=list?parseCatalog(reply):requestId?parseReceipt(reply,requestId):undefined;
    if(!value)return deny(writing?'COMMIT_UNKNOWN':'ASSET_UNAVAILABLE',503);
    if(native&&lookup&&'state' in value&&value.state==='pending')headers.set(assetReconcileHeader,'v1');
    return Response.json(value,{headers});
  }catch(error){
    const status=error instanceof BusinessError?error.status:503;
    // Bad or lost success responses have uncertain commit state for a mutation.
    if(writing&&status>=500&&requestId)return Response.json({state:'unknown',requestId},{status:503,headers});
    return Response.json({code:error instanceof BusinessError?error.code:'ASSET_UNAVAILABLE'},{status,headers});
  }
}
