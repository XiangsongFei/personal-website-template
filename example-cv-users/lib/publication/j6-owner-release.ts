import {createSession} from '../auth/session';
import {businessBinding,createBusinessBinding} from '../business/binding.mjs';
import {BusinessError,deny,exact,uuid} from '../business/protocol.mjs';
import {createS36RpcTransport} from '../business/s36-rpc-transport.mjs';
import type {UsersEnv} from '../config';
import {workspaceScopeHeader} from '../editor/introduction-dto';
import {authorizeDraft,introductionEnabled,introductionService,readDraftCommand} from '../site/introduction-server';

import {j6OwnerPath} from './j6-release-contract';
export {j6OwnerPath};
const endpoint='https://users.j6-owner-release.example.invalid';
const rpcName='j6_owner_release';
const validRevision=(value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
const verifiedOrigin=(value:unknown)=>typeof value==='string'&&/^https:\/\/[a-z][a-z0-9-]{1,46}[a-z0-9]\.sites\.example\.test$/.test(value);

export function j6OwnerEnabled(env:UsersEnv){
  return introductionEnabled(env)&&env.USERS_J6_OWNER_MODE==='candidate'&&typeof env.USERS_J6_OWNER_RPC?.fetch==='function';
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
    const settings={project:auth.project,authIssuer:auth.authIssuer,privateOrigin:endpoint,
      registrarHost:new URL(endpoint).hostname,testOnly:true};
    const binding=createBusinessBinding(settings);
    const rpc=createS36RpcTransport({scope:businessBinding(binding),project:auth.project,endpoint,identity:auth.identity,
      mtls:env.USERS_J6_OWNER_RPC!,enabled:true,checkRpc(name:string){if(name!==rpcName)deny('INVALID_INPUT',400);},
      rpcResponseLimit:()=>4096});
    let command:null|Record<string,unknown>=null;
    if(view!=='status'){
      const {siteId,...input}=exact(await readDraftCommand(request,4096),
        ['siteId','action','sourceVersionId','publicationRevision','requestId']);
      if(siteId!==target)return deny('BUSINESS_DENIED',403);
      if(!uuid(input.requestId)||!validRevision(input.publicationRevision)||(
        input.action==='publish'?!uuid(input.sourceVersionId):input.action!=='withdraw'||input.sourceVersionId!==null))
        return deny('INVALID_INPUT',400);
      command=input;
    }
    const reply=await rpc(auth.handle,rpcName,{target,view_key:view,command});
    try{
      if(view==='status'){
        const state=exact(reply,['siteId','revision','snapshotId','sourceVersionId','verifiedOrigin']);
        if(state.siteId!==target||!validRevision(state.revision)||(state.snapshotId!==null&&!uuid(state.snapshotId))||
          (state.sourceVersionId!==null&&(!uuid(state.sourceVersionId)||state.snapshotId===null))||
          (state.verifiedOrigin!==null&&!verifiedOrigin(state.verifiedOrigin)))throw Error('J6_OWNER_STATUS');
        return Response.json(state,{headers});
      }
      if(view==='receipt'&&JSON.stringify(reply)==='{"state":"unknown"}')return Response.json(reply,{headers});
      const entry=exact(reply,['state','receipt']);
      const receipt=exact(entry.receipt,['site_id','requestId','digest','changed','pointer']);
      const pointer=exact(receipt.pointer,['revision','snapshotId']);
      if(entry.state!=='confirmed'||receipt.site_id!==target||receipt.requestId!==command!.requestId||
        typeof receipt.digest!=='string'||!/^[a-f0-9]{64}$/.test(receipt.digest)||typeof receipt.changed!=='boolean'||
        !validRevision(pointer.revision)||pointer.revision!==(command!.publicationRevision as number)+Number(receipt.changed)||
        (command!.action==='publish'?!uuid(pointer.snapshotId):pointer.snapshotId!==null))throw Error('J6_OWNER_RECEIPT');
      return Response.json(entry,{headers});
    }catch{return deny('J6_RELEASE_UNAVAILABLE',503);}
  }catch(error){
    return Response.json({code:error instanceof BusinessError?error.code:'J6_RELEASE_UNAVAILABLE'},
      {status:error instanceof BusinessError?error.status:503,headers});
  }
}
