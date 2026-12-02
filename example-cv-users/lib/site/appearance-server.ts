import {createSession} from '../auth/session';
import {businessBinding,createBusinessBinding} from '../business/binding.mjs';
import {BusinessError,deny,exact,uuid} from '../business/protocol.mjs';
import {createS36RpcTransport} from '../business/s36-rpc-transport.mjs';
import type {UsersEnv} from '../config';
import {appearancePath,parsePersistedAppearance} from '../editor/appearance-persistence';
import {workspaceScopeHeader} from '../editor/introduction-dto';
import {authorizeDraft,introductionEnabled,introductionService,readDraftCommand} from './introduction-server';

const endpoint='https://users.appearance.example.invalid';
const rpcName='j5_owner_appearance';

export function appearanceEnabled(env:UsersEnv) {
  return introductionEnabled(env)&&env.USERS_APPEARANCE_MODE==='candidate'&&
    typeof env.USERS_APPEARANCE_RPC?.fetch==='function';
}

function snapshot(value:unknown,siteId:string) {
  const row=exact(value,['siteId','revision','appearance']);
  if(row.siteId!==siteId||!Number.isSafeInteger(row.revision)||row.revision<0||
    ((row.revision===0)!==(row.appearance===null)))return deny('APPEARANCE_UNAVAILABLE',503);
  return {siteId,revision:row.revision,appearance:row.appearance===null?null:parsePersistedAppearance(row.appearance)};
}

function verifiedResponse<T>(parse:()=>T):T {
  try { return parse(); }
  catch { return deny('APPEARANCE_UNAVAILABLE',503); }
}

export async function appearanceAPI(request:Request,env:UsersEnv) {
  const headers=new Headers({'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store',
    'Cloudflare-CDN-Cache-Control':'no-store','Referrer-Policy':'no-referrer',
    'X-Content-Type-Options':'nosniff',Vary:'Cookie'});
  try {
    const url=new URL(request.url);
    const action=request.method==='GET'&&url.pathname===appearancePath?'read':
      request.method==='POST'&&url.pathname===appearancePath?'save':
      request.method==='POST'&&url.pathname===appearancePath+'/receipt'?'receipt':null;
    if(!appearanceEnabled(env)||url.origin!==env.USERS_APP_ORIGIN||url.search||!action)return deny('NOT_FOUND',404);
    if(request.headers.get('sec-fetch-site')==='cross-site'||(action!=='read'&&
      (request.headers.get('origin')!==url.origin||request.headers.get('content-type')!=='application/json')))return deny();
    const session=createSession(env,request.headers.get('cookie')??'','account',{allowRefresh:false});
    const auth=await authorizeDraft(env,session);
    if(request.headers.get(workspaceScopeHeader)!==auth.scope)return deny('WORKSPACE_CHANGED',409);
    headers.set(workspaceScopeHeader,auth.scope);
    const siteId=await introductionService(env,auth).mine(auth.handle);
    if(siteId===null)return deny('BUSINESS_DENIED',403);
    const settings={project:auth.project,authIssuer:auth.authIssuer,privateOrigin:endpoint,
      registrarHost:new URL(endpoint).hostname,testOnly:true};
    const binding=createBusinessBinding(settings);
    const rpc=createS36RpcTransport({scope:businessBinding(binding),project:auth.project,endpoint,identity:auth.identity,
      mtls:env.USERS_APPEARANCE_RPC!,enabled:true,checkRpc(name:string){if(name!==rpcName)deny('INVALID_INPUT',400);},
      rpcResponseLimit:()=>4096});
    if(action==='read') {
      const result=await rpc(auth.handle,rpcName,{target:siteId,action,command:null});
      return Response.json(verifiedResponse(()=>snapshot(result,siteId)),{headers});
    }
    const body=exact(await readDraftCommand(request,4096),['siteId','requestId','expectedRevision','appearance']);
    if(body.siteId!==siteId)return deny('BUSINESS_DENIED',403);
    if(!uuid(body.requestId)||!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0||
      body.expectedRevision>=Number.MAX_SAFE_INTEGER)return deny('INVALID_INPUT',400);
    const command={requestId:body.requestId,expectedRevision:body.expectedRevision,appearance:parsePersistedAppearance(body.appearance)};
    const result=await rpc(auth.handle,rpcName,{target:siteId,action,command});
    if(action==='receipt'&&JSON.stringify(result)==='{"state":"unknown"}')
      return Response.json({state:'unknown'},{headers});
    const response=verifiedResponse(()=>{
      const detail=exact(result,['state','requestId','snapshot']);
      const value=snapshot(detail.snapshot,siteId);
      if(detail.state!=='saved'||detail.requestId!==body.requestId||value.revision!==body.expectedRevision+1||
        JSON.stringify(value.appearance)!==JSON.stringify(command.appearance))return deny('APPEARANCE_UNAVAILABLE',503);
      return {state:'saved',requestId:detail.requestId,snapshot:value};
    });
    return Response.json(response,{headers});
  } catch(error) {
    const status=error instanceof BusinessError?error.status:503;
    return Response.json({code:error instanceof BusinessError?error.code:'APPEARANCE_UNAVAILABLE'},{status,headers});
  }
}
