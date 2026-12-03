import {createSession} from '../auth/session';
import {businessBinding,createBusinessBinding} from '../business/binding.mjs';
import {BusinessError,deny,exact} from '../business/protocol.mjs';
import {createS36RpcTransport} from '../business/s36-rpc-transport.mjs';
import type {UsersEnv} from '../config';
import {workspaceScopeHeader} from '../editor/introduction-dto';
import {authorizeDraft,introductionEnabled,introductionService,readDraftCommand} from '../site/introduction-server';

import {draftMetadataEnabled} from '../site/draft-metadata-server';
import {j6OwnerPath} from './j6-release-contract';
import {ownerReleaseProjectionEnabled,ownerReleaseRpcOrigin,ownerReleaseRoutine,readReleaseCall,
  readReleaseCommand,readReleaseReply,releaseReplyLimit} from './owner-site-release-contract';
export {j6OwnerPath};
const testEndpoint='https://users.j6-owner-release.example.invalid';
const testRoutine='j6_owner_release';

export function j6OwnerEnabled(env:UsersEnv){
  if(!introductionEnabled(env))return false;
  if(env.USERS_MODE==='production')return env.USERS_J6_OWNER_MODE==='owner-v1'&&
    draftMetadataEnabled(env)&&ownerReleaseProjectionEnabled(env)&&typeof env.USERS_OWNER_RELEASE_RPC?.fetch==='function';
  return env.USERS_MODE==='isolated'&&env.USERS_J6_OWNER_MODE==='candidate'&&typeof env.USERS_J6_OWNER_RPC?.fetch==='function';
}

export async function j6OwnerRelease(request:Request,env:UsersEnv){
  const headers=new Headers({'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store',
    'Cloudflare-CDN-Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',Vary:'Cookie'});
  try{
    const url=new URL(request.url);
    const view=request.method==='GET'&&url.pathname===j6OwnerPath?'status':
      request.method==='POST'&&url.pathname===j6OwnerPath?'submit':
      request.method==='POST'&&url.pathname===j6OwnerPath+'/receipt'?'receipt':null;
    if(!j6OwnerEnabled(env)||url.origin!==env.USERS_APP_ORIGIN||url.search||!view)return deny('NOT_FOUND',404);
    if(request.headers.get('sec-fetch-site')==='cross-site'||(view!=='status'&&
      (request.headers.get('origin')!==url.origin||request.headers.get('content-type')!=='application/json')))return deny();
    const session=createSession(env,request.headers.get('cookie')??'','account',{allowRefresh:false});
    const auth=await authorizeDraft(env,session);
    if(request.headers.get(workspaceScopeHeader)!==auth.scope)return deny('WORKSPACE_CHANGED',409);
    headers.set(workspaceScopeHeader,auth.scope);
    const target=await introductionService(env,auth).mine(auth.handle);
    if(target===null)return deny('BUSINESS_DENIED',403);
    const production=env.USERS_MODE==='production';
    const endpoint=production?ownerReleaseRpcOrigin:testEndpoint;
    const routine=production?ownerReleaseRoutine:testRoutine;
    const settings={project:auth.project,authIssuer:auth.authIssuer,privateOrigin:endpoint,
      registrarHost:new URL(endpoint).hostname,testOnly:!production};
    const binding=createBusinessBinding(settings);
    const rpc=createS36RpcTransport({scope:businessBinding(binding),project:auth.project,endpoint,identity:auth.identity,
      mtls:production?env.USERS_OWNER_RELEASE_RPC:env.USERS_J6_OWNER_RPC,enabled:true,checkRpc(name:string,payload:unknown){
        if(name!==routine)return deny('INVALID_INPUT',400);
        readReleaseCall(payload);
      },rpcResponseLimit:()=>releaseReplyLimit});
    let command:null|Record<string,unknown>=null;
    if(view!=='status'){
      const {siteId,...input}=exact(await readDraftCommand(request,4096),
        ['siteId','action','sourceVersionId','publicationRevision','requestId']);
      if(siteId!==target)return deny('BUSINESS_DENIED',403);
      command=readReleaseCommand(input);
    }
    const body={target,view_key:view,command};
    const reply=await rpc(auth.handle,routine,body);
    try{
      return Response.json(readReleaseReply(reply,readReleaseCall(body),production),{headers});
    }catch{return deny('J6_RELEASE_UNAVAILABLE',503);}
  }catch(error){
    return Response.json({code:error instanceof BusinessError?error.code:'J6_RELEASE_UNAVAILABLE'},
      {status:error instanceof BusinessError?error.status:503,headers});
  }
}
