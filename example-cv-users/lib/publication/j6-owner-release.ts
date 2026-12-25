import {privateOwner,ownerHost} from '../site/private-owner';
import {managedPublishing} from '../site/managed-publishing';
import {managedTextSource} from './managed-text-source';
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
import {readReviewInput,readTextReview,readTextStatus,textReviewPath} from './text-review';
import {resumeTextEnabled} from '../site/resume-text-server';
export {j6OwnerPath};

// No production or staging mode may select the synthetic version service.
export function textRehearsalEnabled(env:UsersEnv){
  return !!managedPublishing(env)||env.USERS_MODE==='isolated'&&(env.USERS_J6_OWNER_MODE==='text-rehearsal'||
    env.USERS_J6_OWNER_MODE==='text-postgres'&&env.USERS_RESUME_TEXT_PREVIEW_MODE==='batched-private')&&
    env.USERS_PUBLICATION_PUBLIC_MODE==='j6-candidate'&&typeof env.USERS_J6_PUBLIC_RELEASE?.fetch==='function'&&
    typeof env.USERS_J6_OWNER_RPC?.fetch==='function'&&resumeTextEnabled(env)&&draftMetadataEnabled(env);
}

const testEndpoint='https://users.j6-owner-release.example.invalid';
const testRoutine='j6_owner_release';

export function j6OwnerEnabled(env:UsersEnv){
  if(!introductionEnabled(env))return false;
  if(env.USERS_MODE==='production')return env.USERS_J6_OWNER_MODE==='owner-v1'&&
    draftMetadataEnabled(env)&&ownerReleaseProjectionEnabled(env)&&typeof env.USERS_OWNER_RELEASE_RPC?.fetch==='function';
  return textRehearsalEnabled(env)||env.USERS_MODE==='isolated'&&env.USERS_J6_OWNER_MODE==='candidate'&&typeof env.USERS_J6_OWNER_RPC?.fetch==='function';
}

export async function j6OwnerRelease(request:Request,env:UsersEnv){
  const headers=new Headers({'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store',
    'Cloudflare-CDN-Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',Vary:'Cookie'});
  try{
    const url=new URL(request.url);
    const pilot=privateOwner(env);
    const managed=pilot??managedPublishing(env);
    const persistent=!!managed||env.USERS_MODE==='isolated'&&env.USERS_J6_OWNER_MODE==='text-postgres';
    const review=url.pathname===textReviewPath&&(!!pilot||textRehearsalEnabled(env));
    const view=review&&request.method==='GET'?'details':review&&request.method==='POST'?'review':
      request.method==='GET'&&url.pathname===j6OwnerPath?'status':
      request.method==='POST'&&url.pathname===j6OwnerPath?'submit':
      request.method==='POST'&&url.pathname===j6OwnerPath+'/receipt'?'receipt':null;
    if(pilot&&view==='submit')return deny('NOT_FOUND',404);
    if(!(pilot||j6OwnerEnabled(env))||url.origin!==env.USERS_APP_ORIGIN||url.search||!view)return deny('NOT_FOUND',404);
    if(request.headers.get('sec-fetch-site')==='cross-site'||(request.method!=='GET'&&
      (request.headers.get('origin')!==url.origin||request.headers.get('content-type')!=='application/json')))return deny();
    const session=createSession(env,request.headers.get('cookie')??'','account',{allowRefresh:false});
    const auth=await authorizeDraft(env,session);
    if(pilot&&!await pilot.eligible(auth.uid))return deny('BUSINESS_DENIED',403);
    if(request.headers.get(workspaceScopeHeader)!==auth.scope)return deny('WORKSPACE_CHANGED',409);
    headers.set(workspaceScopeHeader,auth.scope);
    const intro=introductionService(env,auth);
    const target=await intro.mine(auth.handle);
    if(target===null)return deny('BUSINESS_DENIED',403);
    const production=env.USERS_MODE==='production';
    const endpoint=managed?.endpoint??(production?ownerReleaseRpcOrigin:testEndpoint);
    const routine=managed?'s5_release':production?ownerReleaseRoutine:testRoutine;
    const settings={project:auth.project,authIssuer:auth.authIssuer,privateOrigin:endpoint,
      registrarHost:new URL(endpoint).hostname,testOnly:!production};
    const binding=createBusinessBinding(settings);
    const rpc=createS36RpcTransport({scope:businessBinding(binding),project:auth.project,endpoint,identity:auth.identity,
      mtls:managed?.mtls??(production?env.USERS_OWNER_RELEASE_RPC:env.USERS_J6_OWNER_RPC),enabled:true,checkRpc(name:string,payload:unknown){
        if(name!==routine)return deny('INVALID_INPUT',400);
        if(!review)return readReleaseCall(payload);
        const row=exact(payload,['target','view_key','command']);
        if(managed&&view==='review'&&row.target===target&&row.view_key==='source'&&row.command===null)return;
        if(row.target!==target||row.view_key!==view)return deny('INVALID_INPUT',400);
        if(view==='details'&&row.command===null)return;
        if(view!=='review')return deny('INVALID_INPUT',400);
        if(managed){
          const {basis,...fields}=row.command;
          if(!basis)return deny('INVALID_INPUT',400);
          readReviewInput({...fields,siteId:target},target,true);
        }else readReviewInput({...row.command,siteId:target},target,persistent);
      },rpcResponseLimit:()=>view==='review'?2_000_000:releaseReplyLimit});
    if(view==='details'||view==='review'){
      const input=view==='review'?readReviewInput(await readDraftCommand(request,4096),target,persistent):null;
      let command=input;
      if(managed&&input){
        if(pilot&&input.slug!=='xiangsongfei')return deny('BUSINESS_DENIED',403);
        const source=await managedTextSource(target,()=>rpc(auth.handle,routine,{target,view_key:'source',command:null}));
        // Only the server may attach the basis. The DB re-reads the material
        // and checks every revision at review and again at commit.
        const basis={introduction:source.introduction.revision,
          sections:Object.fromEntries(source.sections.map(row=>[row.section,row.revision]))};
        command=Object.assign({},input,{basis});
      }
      const reply=await rpc(auth.handle,routine,{target,view_key:view,command});
      try{
        return Response.json(input?readTextReview(reply,target,input,pilot?ownerHost:undefined):readTextStatus(reply,target,persistent,pilot?ownerHost:undefined),{headers});
      }catch{return deny('J6_RELEASE_UNAVAILABLE',503);}
    }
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
