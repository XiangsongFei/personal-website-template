import {createSession} from '../auth/session';
import {businessBinding,createBusinessBinding} from '../business/binding.mjs';
import {createS36RpcTransport} from '../business/s36-rpc-transport.mjs';
import {withCredential} from '../business/identity.mjs';
import {BusinessError,deny,sha256} from '../business/protocol.mjs';
import {TARGET,type UsersEnv} from '../config';
import {workspaceScopeHeader} from '../editor/introduction-dto';
import {authorizeDraft,readDraftCommand} from '../site/introduction-server';
import {
  assetId,assetKind,assetLimit,assetMime,assetSha256,expectedAssetSha256Header,filename,filesPath,
  parseCatalog,parseReceipt,pdfLimit,referenceCommand,
} from './contract';
import {ownerCatalogOrigin,ownerCatalogResponseLimit,ownerCatalogRoutine,readOwnerCatalogCall,readOwnerCatalogReply}
  from './owner-catalog-contract';
import {ownerReferenceOrigin,ownerReferenceRoutine,readOwnerReferenceCall,readOwnerReferenceReceipt,readOwnerReferenceStatus,
  type OwnerReferenceCall} from './owner-reference-contract';

const adapterOrigin='https://users.assets.example.invalid';
const assetHeaders={'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store','Cloudflare-CDN-Cache-Control':'no-store',
  'Cross-Origin-Resource-Policy':'same-origin','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',Vary:'Cookie'};

export function assetsEnabled(env:UsersEnv){
  return env.USERS_MODE==='isolated'&&env.USERS_PRIVATE_ASSETS_MODE==='candidate'&&
    typeof env.USERS_PRIVATE_ASSETS?.fetch==='function';
}
export function ownerCatalogEnabled(env:UsersEnv){
  return env.USERS_MODE==='production'&&env.USERS_PROJECT_REF===TARGET&&env.USERS_OWNER_FILE_CATALOG_MODE==='owner-read-v1'&&
    env.USERS_PRIVATE_ASSET_CONTENT_MODE==='owner-version'&&typeof env.USERS_PRIVATE_ASSET_CONTENT?.fetch==='function'&&
    typeof env.USERS_OWNER_FILE_CATALOG_RPC?.fetch==='function';
}

export function ownerReferenceEnabled(env:UsersEnv){
  return ownerCatalogEnabled(env)&&env.USERS_OWNER_FILE_REFERENCE_MODE==='owner-v1'&&
    typeof env.USERS_OWNER_FILE_REFERENCE_RPC?.fetch==='function';
}

function callOwnerReference(env:UsersEnv,auth:Awaited<ReturnType<typeof authorizeDraft>>,call:OwnerReferenceCall){
  const settings={project:auth.project,authIssuer:auth.authIssuer,privateOrigin:ownerReferenceOrigin,
    registrarHost:new URL(ownerReferenceOrigin).hostname,testOnly:false};
  const rpc=createS36RpcTransport({scope:businessBinding(createBusinessBinding(settings)),enabled:ownerReferenceEnabled(env),
    endpoint:ownerReferenceOrigin,project:auth.project,identity:auth.identity,mtls:env.USERS_OWNER_FILE_REFERENCE_RPC,
    knownNotFound:true,timeoutMs:5000,rpcResponseLimit:()=>1024,checkRpc(name:string,input:unknown){
      if(name!==ownerReferenceRoutine)return deny('INVALID_INPUT',400);
      readOwnerReferenceCall(input);
    }});
  return rpc(auth.handle,ownerReferenceRoutine,call);
}

export async function ownerCatalogAPI(request:Request,env:UsersEnv){
  const headers=new Headers(assetHeaders);
  try{
    const url=new URL(request.url);
    if(!ownerCatalogEnabled(env)||url.origin!==env.USERS_APP_ORIGIN||url.pathname!==filesPath||url.search||request.method!=='GET')
      return deny('NOT_FOUND',404);
    if(request.headers.get('sec-fetch-site')==='cross-site')return deny('BUSINESS_DENIED',403);
    const auth=await authorizeDraft(env,createSession(env,request.headers.get('cookie')??'','account',{allowRefresh:false}));
    if(request.headers.get(workspaceScopeHeader)!==auth.scope)return deny('WORKSPACE_CHANGED',409);
    const settings={project:auth.project,authIssuer:auth.authIssuer,privateOrigin:ownerCatalogOrigin,
      registrarHost:new URL(ownerCatalogOrigin).hostname,testOnly:false};
    const rpc=createS36RpcTransport({scope:businessBinding(createBusinessBinding(settings)),enabled:true,
      endpoint:ownerCatalogOrigin,project:auth.project,identity:auth.identity,mtls:env.USERS_OWNER_FILE_CATALOG_RPC,
      timeoutMs:5000,rpcResponseLimit:()=>ownerCatalogResponseLimit,checkRpc(name:string,input:unknown){
        if(name!==ownerCatalogRoutine)return deny('INVALID_INPUT',400);
        readOwnerCatalogCall(input);
      }});
    const reference=ownerReferenceEnabled(env)?callOwnerReference(env,auth,{action:'status',args:{}})
      .then(value=>readOwnerReferenceStatus(value).enabled).catch(()=>false):false;
    const catalog=readOwnerCatalogReply(await rpc(auth.handle,ownerCatalogRoutine,{}));
    catalog.capabilities.reference=await reference;
    headers.set(workspaceScopeHeader,auth.scope);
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
    if(request.headers.get(workspaceScopeHeader)!==auth.scope)return deny('WORKSPACE_CHANGED',409);
    headers.set(workspaceScopeHeader,auth.scope);
    let call:OwnerReferenceCall;
    if(route.action==='reference'){
      if(request.headers.get('content-type')!=='application/json')return deny('INVALID_INPUT',400);
      const args=referenceCommand(await readDraftCommand(request,2048));
      if(!args)return deny('INVALID_INPUT',400);
      call={action:'reference',args};
      writingRequest=args.requestId;
    }else{
      call={action:'receipt',args:{requestId:route.requestId}};
    }
    const row=readOwnerReferenceReceipt(await callOwnerReference(env,auth,call),call.args.requestId);
    return Response.json(row,{headers});
  }catch(error){
    const code=error instanceof BusinessError?error.code:'ASSET_UNAVAILABLE';
    const status=error instanceof BusinessError?error.status:503;
    if(writingRequest&&status>=500&&code!=='NOT_CONFIGURED')return Response.json({state:'unknown',requestId:writingRequest},{status:503,headers});
    return Response.json({code:code==='REQUEST_CONFLICT'?'ASSET_CONFLICT':code==='NOT_FOUND'?'ASSET_NOT_AVAILABLE':code},
      {status,headers});
  }
}

function isContentRead(path:string,method:string){
  const [id,action,...extra]=path.slice(filesPath.length+1).split('/');
  return method==='GET'&&path.startsWith(filesPath+'/')&&extra.length===0&&action==='content'&&assetId(id);
}

export function privateAssetAdapter(env:UsersEnv,path:string,method:string){
  if(path!==filesPath&&!path.startsWith(filesPath+'/'))return;
  // The content service authorizes this specific read. Catalogs, uploads, and
  // operation receipts still require the separate full asset binding.
  if(isContentRead(path,method)&&typeof env.USERS_PRIVATE_ASSET_CONTENT?.fetch==='function'&&
    (env.USERS_MODE==='isolated'||(env.USERS_MODE==='production'&&env.USERS_PRIVATE_ASSET_CONTENT_MODE==='owner-version')))
    return env.USERS_PRIVATE_ASSET_CONTENT;
  if(assetsEnabled(env))return env.USERS_PRIVATE_ASSETS;
}

async function boundedBytes(body:ReadableStream<Uint8Array>|null,limit:number){
  if(!body)return deny('INVALID_CONTENT',400) as never;
  const reader=body.getReader();
  const chunks:Uint8Array[]=[];
  let size=0;
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>limit)return deny('FILE_TOO_LARGE',413) as never;
      chunks.push(value);
    }
  }finally{
    await reader.cancel().catch(()=>{});
  }
  if(!size)return deny('INVALID_CONTENT',400) as never;
  const bytes=new Uint8Array(size);
  let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  return bytes;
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
  let writing=false;
  let requestId:string|undefined;
  try{
    const adapter=privateAssetAdapter(env,url.pathname,request.method);
    if(!adapter||url.origin!==env.USERS_APP_ORIGIN||url.search||!(list||content||lookup||upload||reference))
      return deny('NOT_FOUND',404);
    if(request.headers.get('sec-fetch-site')==='cross-site'||((upload||reference)&&request.headers.get('origin')!==url.origin))
      return deny('BUSINESS_DENIED',403);
    const expected=content?request.headers.get(expectedAssetSha256Header):null;
    if(content&&(expected!==null||env.USERS_MODE==='production')&&!assetSha256(expected))
      return deny('INVALID_CONTENT',400);
    const auth=await authorizeDraft(env,createSession(env,request.headers.get('cookie')??'','account',{allowRefresh:false}));
    if(request.headers.get(workspaceScopeHeader)!==auth.scope)return deny('WORKSPACE_CHANGED',409);
    headers.set(workspaceScopeHeader,auth.scope);
    const forwarded=new Headers({'Cache-Control':'no-store'});
    if(expected)forwarded.set(expectedAssetSha256Header,expected);
    let body:ArrayBuffer|string|undefined;
    if(upload){
      const kind=request.headers.get('x-asset-kind');
      const key=request.headers.get('x-request-id');
      let name;
      try{name=filename(decodeURIComponent(request.headers.get('x-asset-name')??''));}catch{/* malformed filename */}
      if(!assetKind(kind)||!assetId(key)||!name||request.headers.get('content-type')!==assetMime(kind))
        return deny('INVALID_CONTENT',400);
      const bytes=await boundedBytes(request.body,assetLimit(kind));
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
      requestId=command.requestId;
      body=JSON.stringify(command);
      forwarded.set('content-type','application/json');
    }else if(lookup){
      requestId=parts[1];
    }
    writing=upload||reference;
    const timeout=AbortSignal.timeout(30_000);
    const upstream=await withCredential(auth.handle,(token:string)=>{
      forwarded.set('authorization','Bearer '+token);
      return adapter.fetch(adapterOrigin+url.pathname,{
        method:request.method,body,headers:forwarded,redirect:'manual',
        signal:content?AbortSignal.any([request.signal,timeout]):timeout,
      });
    });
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
        !assetSha256(digest)||(expected!==null&&digest!==expected)){
        await upstream.body?.cancel();
        return deny('ASSET_NOT_AVAILABLE',404);
      }
      const bytes=await boundedBytes(upstream.body,mime==='image/png'?assetLimit('image'):pdfLimit);
      if(await sha256(bytes)!==digest)return deny('ASSET_NOT_AVAILABLE',404);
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
    return Response.json(value,{headers});
  }catch(error){
    const status=error instanceof BusinessError?error.status:503;
    // Bad or lost success responses have uncertain commit state for a mutation.
    if(writing&&status>=500&&requestId)return Response.json({state:'unknown',requestId},{status:503,headers});
    return Response.json({code:error instanceof BusinessError?error.code:'ASSET_UNAVAILABLE'},{status,headers});
  }
}
