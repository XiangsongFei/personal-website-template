import {createSession} from '../auth/session';
import {withCredential} from '../business/identity.mjs';
import {businessBinding,createBusinessBinding} from '../business/binding.mjs';
import {createS36RpcTransport} from '../business/s36-rpc-transport.mjs';
import {BusinessError,sha256} from '../business/protocol.mjs';
import {TARGET,type UsersEnv} from '../config';
import {workspaceScopeHeader} from '../editor/introduction-dto';
import {authorizeDraft,readDraftCommand} from '../site/introduction-server';
import {filename,pdfLimit} from '../assets/contract';
import {boundedBytes} from '../assets/bounded-body';
import {ownerSharePath,pdfDownloadName,recipientPdfPath,shareCatalog,shareCommand,shareDigestPattern,shareLookup,shareReceipt,shareTokenPattern,tokenDigest,utcInstant} from './contract';

import {ordinaryShareOwnerOrigin,ordinaryShareReplyLimit,ordinaryShareRoutine,ownerShareCall,readOwnerShareCall}
  from './owner-pdf-share-rpc';

const ownerOrigin='https://users.pdf-share-owner.example.invalid';
const readerOrigin='https://users.pdf-share-reader.example.invalid';
export const verifiedShareReaderOrigin='https://pdf-share-reader.internal.example-cv.com';
export const ordinaryShareRecipientOrigin='https://share.example-cv.com';
const unavailable=new Set([400,403,404,409,422,429]);
const security={
  'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store','Cloudflare-CDN-Cache-Control':'no-store',
  'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY',
  'Cross-Origin-Resource-Policy':'same-origin','X-Robots-Tag':'noindex, nofollow, noarchive',
};
export const shareUnavailable=()=>new Response(null,{status:404,headers:security});
export function recipientPageHeaders(headers:Headers){
  for(const [k,v] of Object.entries(security))headers.set(k,v);
  headers.set('Content-Security-Policy',"default-src 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; font-src 'self' data: blob:; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'; object-src 'none'");
}
function isolated(env:UsersEnv){
  return env.USERS_MODE==='isolated'&&env.USERS_PROJECT_REF==='isolated-users'&&env.USERS_PDF_SHARE_MODE==='candidate';
}
function productionShare(env:UsersEnv){
  return env.USERS_MODE==='production'&&env.USERS_PROJECT_REF===TARGET&&
    env.USERS_APP_ORIGIN==='https://admin.example-cv.com'&&env.USERS_SUPABASE_URL==='https://'+TARGET+'.supabase.co';
}
export function shareOwnerEnabled(env:UsersEnv){
  return (productionShare(env)&&env.USERS_PDF_SHARE_MODE==='owner-v1'&&typeof env.USERS_OWNER_PDF_SHARE?.fetch==='function')||
    (isolated(env)&&typeof env.USERS_PDF_SHARE_OWNER?.fetch==='function');
}
export function shareRecipientOrigin(env:UsersEnv){
  if(productionShare(env)){
    if(env.USERS_PDF_SHARE_RECIPIENT_MODE==='verified-v1'&&env.USERS_PDF_SHARE_ORIGIN===ordinaryShareRecipientOrigin&&
       typeof env.USERS_VERIFIED_PDF_SHARE_READER?.fetch==='function')return ordinaryShareRecipientOrigin;
    return undefined;
  }
  if(!isolated(env)||typeof env.USERS_PDF_SHARE_READER?.fetch!=='function')return undefined;
  try{
    const origin=new URL(env.USERS_PDF_SHARE_ORIGIN??env.USERS_APP_ORIGIN);
    return origin.protocol==='https:'&&origin.origin===(env.USERS_PDF_SHARE_ORIGIN??env.USERS_APP_ORIGIN)&&
      ['localhost','127.0.0.1'].includes(origin.hostname)?origin.origin:undefined;
  }catch{return undefined;}
}
export async function ownerShareAPI(request:Request,env:UsersEnv){
  const url=new URL(request.url),headers=new Headers({...security,Vary:'Cookie'});
  const list=request.method==='GET'&&url.pathname===ownerSharePath;
  const receipt=request.method==='POST'&&url.pathname===ownerSharePath+'/receipt';
  const write=request.method==='POST'&&url.pathname===ownerSharePath;
  if(!shareOwnerEnabled(env)||url.origin!==env.USERS_APP_ORIGIN||url.search||!(list||receipt||write))return shareUnavailable();
  if(request.headers.get('sec-fetch-site')==='cross-site'||(!list&&(request.headers.get('origin')!==url.origin||
    request.headers.get('content-type')!=='application/json')))return new Response(null,{status:403,headers});
  let key:string|undefined;
  try{
    const auth=await authorizeDraft(env,createSession(env,request.headers.get('cookie')??'','account',{allowRefresh:false}));
    if(request.headers.get(workspaceScopeHeader)!==auth.scope)return new Response(null,{status:409,headers});
    headers.set(workspaceScopeHeader,auth.scope);
    const input=list?undefined:await readDraftCommand(request,2048);
    const command=receipt?undefined:shareCommand(input);
    const lookup=receipt?shareLookup(input):undefined;
    const payload=command??lookup;
    if(!list&&!payload)return new Response(null,{status:400,headers});
    const production=productionShare(env);
    if(production&&command?.action==='create'&&!shareRecipientOrigin(env))return new Response(null,{status:409,headers});
    key=payload?.key;
    let value:unknown;
    if(production){
      const settings={project:auth.project,authIssuer:auth.authIssuer,privateOrigin:ordinaryShareOwnerOrigin,
        registrarHost:new URL(ordinaryShareOwnerOrigin).hostname,testOnly:false};
      const rpc=createS36RpcTransport({scope:businessBinding(createBusinessBinding(settings)),enabled:true,
        project:auth.project,endpoint:ordinaryShareOwnerOrigin,identity:auth.identity,mtls:env.USERS_OWNER_PDF_SHARE,
        knownNotFound:true,knownRateLimited:true,rpcResponseLimit:()=>ordinaryShareReplyLimit,checkRpc(name:string,input:unknown){
          if(name!==ordinaryShareRoutine)throw new BusinessError('INVALID_INPUT',400);
          readOwnerShareCall(input);
        }});
      value=await rpc(auth.handle,ordinaryShareRoutine,await ownerShareCall(command,lookup));
    }else{
      const upstream=await withCredential(auth.handle,(token:string)=>env.USERS_PDF_SHARE_OWNER!.fetch(ownerOrigin+url.pathname,{
        method:request.method,headers:{authorization:'Bearer '+token,'content-type':'application/json','cache-control':'no-store'},
        body:payload?JSON.stringify(payload):undefined,redirect:'manual',signal:AbortSignal.timeout(20_000),
      }));
      if(!upstream.ok){
        await upstream.body?.cancel();
        if(unavailable.has(upstream.status))return new Response(null,{status:upstream.status,headers});
        throw Error('share unavailable');
      }
      value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await boundedBytes(upstream.body,ordinaryShareReplyLimit)));
    }
    const parsed=list?shareCatalog(value):key?shareReceipt(value,key):undefined;
    if(!parsed)throw Error('share unavailable');
    return Response.json(list?{...parsed,recipientOrigin:shareRecipientOrigin(env)}:parsed,{headers});
  }catch(error){
    const status=error instanceof BusinessError?error.status:503;
    return write&&key&&status>=500?Response.json({key,state:'unknown'},{status:503,headers}):new Response(null,{status,headers});
  }
}
function pdfMetadata(response:Response){
  if(response.status!==200||response.redirected||response.headers.get('content-type')!=='application/pdf')return;
  const rawName=response.headers.get('x-pdf-name')??'';
  let name;
  try{name=filename(decodeURIComponent(rawName));}catch{return;}
  const end=response.headers.get('x-share-expires');
  const hash=response.headers.get('x-asset-sha256')??'';
  const lengthText=response.headers.get('content-length')??'';
  const length=Number(lengthText);
  if(!name||!utcInstant(end)||Date.parse(end)<=Date.now()||!shareDigestPattern.test(hash)||
    !/^[1-9][0-9]{0,8}$/.test(lengthText)||length>pdfLimit)return;
  return {name,end,hash,length};
}

export async function recipientPdfAPI(request:Request,env:UsersEnv){
  const url=new URL(request.url),origin=shareRecipientOrigin(env);
  if(!origin||url.origin!==origin||url.pathname!==recipientPdfPath||url.search||
      request.headers.get('sec-fetch-site')==='cross-site')return shareUnavailable();
  const token=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization')??'')?.[1];
  if(!token||!shareTokenPattern.test(token))return shareUnavailable();
  if(!['GET','HEAD'].includes(request.method))
    return new Response(null,{status:405,headers:{...security,Allow:'GET, HEAD'}});
  try{
    const digest=await tokenDigest(token);
    const range=request.headers.has('range');
    const production=productionShare(env);
    const binding=production?env.USERS_VERIFIED_PDF_SHARE_READER!:env.USERS_PDF_SHARE_READER!;
    const endpoint=production?verifiedShareReaderOrigin:readerOrigin;
    const remaining=AbortSignal.any([request.signal,AbortSignal.timeout(30_000)]);
    const read=(method:string)=>binding.fetch(endpoint+recipientPdfPath,{method,
      headers:{'x-share-digest':digest,'cache-control':'no-store'},redirect:'manual',signal:remaining});
    const upstream=await read(request.method==='HEAD'||range?'HEAD':'GET');
    if(upstream.status===410){await upstream.body?.cancel();return new Response(null,{status:410,headers:security});}
    const metadata=pdfMetadata(upstream);
    if(!metadata){
      await upstream.body?.cancel();
      return shareUnavailable();
    }
    const {name,end,hash,length}=metadata;
    if(range){
      await upstream.body?.cancel();
      return new Response(null,{status:416,headers:{...security,'Accept-Ranges':'none','Content-Range':'bytes */'+length}});
    }
    const headers=new Headers({...security,'Content-Type':'application/pdf','Content-Length':String(length),
      'Accept-Ranges':'none','Content-Disposition':"attachment; filename=\"resume.pdf\"; filename*=UTF-8''"+encodeURIComponent(pdfDownloadName(name)).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16)),
      'Content-Security-Policy':"sandbox; default-src 'none'; frame-ancestors 'none'",
      'X-Pdf-Name':encodeURIComponent(name),'X-Share-Expires':end});
    if(request.method==='HEAD'){await upstream.body?.cancel();return new Response(null,{headers});}
    if(!production)return new Response(upstream.body,{headers});
    const bytes=await boundedBytes(upstream.body,length);
    if(bytes.length!==length||await sha256(bytes)!==hash)return shareUnavailable();
    const current=await read('HEAD');
    const live=pdfMetadata(current);
    await current.body?.cancel();
    if(current.status===410)return new Response(null,{status:410,headers:security});
    if(!live||live.hash!==hash||live.length!==length||live.end!==end||live.name!==name)return shareUnavailable();
    return new Response(bytes,{headers});
  }catch{return shareUnavailable();}
}
