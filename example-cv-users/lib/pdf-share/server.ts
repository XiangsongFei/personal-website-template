import {createSession} from '../auth/session';
import {withCredential} from '../business/identity.mjs';
import {BusinessError} from '../business/protocol.mjs';
import type {UsersEnv} from '../config';
import {workspaceScopeHeader} from '../editor/introduction-dto';
import {authorizeDraft,readDraftCommand} from '../site/introduction-server';
import {filename,pdfLimit} from '../assets/contract';
import {ownerSharePath,pdfDownloadName,recipientPdfPath,shareCatalog,shareCommand,shareDigestPattern,shareLookup,shareReceipt,shareTokenPattern,tokenDigest,utcInstant} from './contract';

const ownerOrigin='https://users.pdf-share-owner.example.invalid';
const readerOrigin='https://users.pdf-share-reader.example.invalid';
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
export function shareOwnerEnabled(env:UsersEnv){
  return isolated(env)&&typeof env.USERS_PDF_SHARE_OWNER?.fetch==='function';
}
export function shareRecipientOrigin(env:UsersEnv){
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
    const command=receipt?shareLookup(input):shareCommand(input);
    if(!list&&!command)return new Response(null,{status:400,headers});
    key=command?.key;
    const upstream=await withCredential(auth.handle,(token:string)=>env.USERS_PDF_SHARE_OWNER!.fetch(ownerOrigin+url.pathname,{
      method:request.method,headers:{authorization:'Bearer '+token,'content-type':'application/json','cache-control':'no-store'},
      body:command?JSON.stringify(command):undefined,redirect:'manual',signal:AbortSignal.timeout(20_000),
    }));
    if(!upstream.ok){
      await upstream.body?.cancel();
      if(unavailable.has(upstream.status))return new Response(null,{status:upstream.status,headers});
      throw Error('share unavailable');
    }
    const value:unknown=await upstream.json();
    const parsed=list?shareCatalog(value):key?shareReceipt(value,key):undefined;
    if(!parsed)throw Error('share unavailable');
    return Response.json(list?{...parsed,recipientOrigin:shareRecipientOrigin(env)}:parsed,{headers});
  }catch(error){
    const status=error instanceof BusinessError?error.status:503;
    return write&&key&&status>=500?Response.json({key,state:'unknown'},{status:503,headers}):new Response(null,{status,headers});
  }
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
    const upstream=await env.USERS_PDF_SHARE_READER!.fetch(readerOrigin+recipientPdfPath,{
      method:request.method==='HEAD'||range?'HEAD':'GET',
      headers:{'x-share-digest':digest,'cache-control':'no-store'},redirect:'manual',signal:AbortSignal.timeout(30_000),
    });
    if(upstream.status===410){await upstream.body?.cancel();return new Response(null,{status:410,headers:security});}
    const rawName=upstream.headers.get('x-pdf-name')??'';
    const name=filename(decodeURIComponent(rawName)), end=upstream.headers.get('x-share-expires');
    const hash=upstream.headers.get('x-asset-sha256')??'';
    const length=Number(upstream.headers.get('content-length'));
    if(upstream.status!==200||!name||!utcInstant(end)||Date.parse(end)<=Date.now()||!shareDigestPattern.test(hash)||
       upstream.headers.get('content-type')!=='application/pdf'||!Number.isInteger(length)||length<1||length>pdfLimit){
      await upstream.body?.cancel();
      return shareUnavailable();
    }
    if(range){
      await upstream.body?.cancel();
      return new Response(null,{status:416,headers:{...security,'Accept-Ranges':'none','Content-Range':'bytes */'+length}});
    }
    const headers=new Headers({...security,'Content-Type':'application/pdf','Content-Length':String(length),
      'Accept-Ranges':'none','Content-Disposition':"attachment; filename=\"resume.pdf\"; filename*=UTF-8''"+encodeURIComponent(pdfDownloadName(name)).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16)),
      'Content-Security-Policy':"sandbox; default-src 'none'; frame-ancestors 'none'",
      'X-Pdf-Name':encodeURIComponent(name),'X-Share-Expires':end});
    if(request.method==='HEAD'){await upstream.body?.cancel();return new Response(null,{headers});}
    // This internal binding exposes only the adapter's post-verification response.
    return new Response(upstream.body,{headers});
  }catch{return shareUnavailable();}
}
