import {imageService,mediaEvent} from '../assets/image-events';
import {readCurrentOwnerCatalog} from '../assets/server';
import {publicationHistoryPath,isCommittedHistoryAction,readHistoryCommand,readHistoryPage,readHistoryDetail,type HistoryListCommand,type HistoryDetailCommand} from './committed-history';
import {checkedChoice,checkedReleaseReceipt,checkedReleaseStatus,isLifecycle} from './address-release';
import {isRenameAction,readRenameCommand,readRenameReply} from './address-rename';
import {confirmedVersion,normalizeSlug,reservation,siteHost,publicConsent} from './workspace-site';
import {accountFiles,privateOwner,ownerHost} from '../site/private-owner';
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
import {readReviewInput,readSelfDetails,readSelfStatus,readTextReview,readTextStatus,textReviewPath,addressPath} from './text-review';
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
    const address=pilot?.general&&request.method==='POST'&&url.pathname===addressPath;
    const history=pilot?.selfPublish&&request.method==='POST'&&url.pathname===publicationHistoryPath;
    const view=history?'history':address?'address':review&&request.method==='GET'?'details':review&&request.method==='POST'?'review':
      request.method==='GET'&&url.pathname===j6OwnerPath?'status':
      request.method==='POST'&&url.pathname===j6OwnerPath?'submit':
      request.method==='POST'&&url.pathname===j6OwnerPath+'/receipt'?'receipt':null;
    if(pilot&&!pilot.general&&view==='submit')return deny('NOT_FOUND',404);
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
    const releaseEnv=env as UsersEnv&{ECV_ADDRESS_RELEASE_SITE?:string;ECV_ADDRESS_RELEASE_MODE?:string};
    const media=imageService(env,target);
    const opted=pilot?.selfPublish&&releaseEnv.ECV_ADDRESS_RELEASE_SITE===target&&(
      (releaseEnv.ECV_ADDRESS_RELEASE_MODE==='text-only-v1'&&!media&&
       !['ECV_MEDIA_PILOT_SITE','ECV_IMAGE_POLICY','ECV_GALLERY_STATE'].some(key=>Object.hasOwn(env,key)))||
      (releaseEnv.ECV_ADDRESS_RELEASE_MODE==='media-v1'&&!!media));
    const production=env.USERS_MODE==='production';
    const endpoint=managed?.endpoint??(production?ownerReleaseRpcOrigin:testEndpoint);
    const routine=managed?'s5_release':production?ownerReleaseRoutine:testRoutine;
    const settings={project:auth.project,authIssuer:auth.authIssuer,privateOrigin:endpoint,
      registrarHost:new URL(endpoint).hostname,testOnly:!production};
    const binding=createBusinessBinding(settings);
    const rpc=createS36RpcTransport({scope:businessBinding(binding),project:auth.project,endpoint,identity:auth.identity,
      mtls:managed?.mtls??(production?env.USERS_OWNER_RELEASE_RPC:env.USERS_J6_OWNER_RPC),enabled:true,knownRateLimited:!!pilot?.selfPublish,checkRpc(name:string,payload:unknown){
        if(name!==routine)return deny('INVALID_INPUT',400);
        if(opted&&(address||view==='details')){
          const row=exact(payload,['target','view_key','command']);
          if(row.target===target&&isLifecycle(row.view_key)){
            if(!address&&row.view_key!=='release-info')return deny('INVALID_INPUT',400);
            checkedChoice(row.view_key,row.command);return;
          }
        }
        if(history){
          const row=exact(payload,['target','view_key','command']);
          if(row.target!==target||!isCommittedHistoryAction(row.view_key))return deny('INVALID_INPUT',400);
          readHistoryCommand(row.view_key,row.command);return;
        }
        if(address){
          const row=exact(payload,['target','view_key','command']);
          if(row.target!==target)return deny('INVALID_INPUT',400);
          if(pilot?.selfPublish&&isRenameAction(row.view_key)){readRenameCommand(row.view_key,row.command);return;}
          if(!['check','reserve'].includes(row.view_key)||!normalizeSlug(row.command?.slug))return deny('INVALID_INPUT',400);
          return;
        }
        if(pilot?.general&&(view==='submit'||pilot.selfPublish&&view==='receipt')){
          const row=exact(payload,['target','view_key','command']);
          if(row.target!==target||row.view_key!==view)return deny('INVALID_INPUT',400);
          const {confirmation,...inner}=row.command;
          if(inner.action==='publish'){
            if(pilot.selfPublish)publicConsent(confirmation,inner.sourceVersionId);
            else confirmedVersion(confirmation,inner.sourceVersionId);
          }else if(confirmation!==undefined)return deny('INVALID_INPUT',400);
          return readReleaseCall({...row,command:inner});
        }
        if(!review)return readReleaseCall(payload);
        const row=exact(payload,['target','view_key','command']);
        if(managed&&view==='review'&&row.target===target&&row.view_key==='source'&&row.command===null)return;
        if(row.target!==target||row.view_key!==view)return deny('INVALID_INPUT',400);
        if(view==='details'&&row.command===null)return;
        if(view!=='review')return deny('INVALID_INPUT',400);
        if(managed){
          const {basis,...fields}=row.command;
          if(!basis)return deny('INVALID_INPUT',400);
          readReviewInput({...fields,siteId:target},target,true,pilot?.selfPublish);
        }else readReviewInput({...row.command,siteId:target},target,persistent);
      },rpcResponseLimit:()=>view==='review'||history?2_000_000:releaseReplyLimit});
    if(history){
      const body=exact(await readDraftCommand(request,512),['action','command']);
      if(!isCommittedHistoryAction(body.action))return deny('INVALID_INPUT',400);
      const command=readHistoryCommand(body.action,body.command);
      const result=await rpc(auth.handle,routine,{target,view_key:body.action,command});
      try{return Response.json(body.action==='history-list'?readHistoryPage(result,target,command as HistoryListCommand):
        readHistoryDetail(result,target,command as HistoryDetailCommand),{headers});}
      catch{return deny('HISTORY_UNAVAILABLE',503);}
    }
    if(address){
      const raw=await readDraftCommand(request,1024);
      if(isLifecycle((raw as {action?:unknown})?.action)){
        if(!opted)return deny('NOT_FOUND',404);
        const body=exact(raw,['siteId','action','command']);
        if(body.siteId!==target)return deny('BUSINESS_DENIED',403);
        const action=body.action;
        if(!isLifecycle(action)||action==='release-info')return deny('INVALID_INPUT',400);
        const command=checkedChoice(action,body.command);
        if(!command)return deny('INVALID_INPUT',400);
        if(media){
          const info=await rpc(auth.handle,routine,{target,view_key:'release-info',command:null});
          // A replay can only reconcile the existing receipt. Never revoke a
          // newer publication after a stale request or a completed transition.
          if(info.version===command.version&&info.slug===command.slug&&
            (action==='release'?['held','published','withdrawn'].includes(info.state):info.state==='recovering')){
            if(!await accountFiles(env,auth.uid))return deny('BUSINESS_DENIED',403);
            const catalog=await readCurrentOwnerCatalog(env,auth);
            if(catalog.siteId!==target)return deny('BUSINESS_DENIED',403);
            await mediaEvent(env,'restore',{site:target});
          }
        }
        const result=await rpc(auth.handle,routine,{target,view_key:action,command});
        return Response.json(checkedReleaseReceipt(result,target,action,command),{headers});
      }
      if(isRenameAction((raw as {action?:unknown})?.action)){
        if(!pilot?.selfPublish)return deny('NOT_FOUND',404);
        const body=exact(raw,['siteId','action','command']);
        if(body.siteId!==target)return deny('BUSINESS_DENIED',403);
        const action=body.action;
        if(!isRenameAction(action))return deny('INVALID_INPUT',400);
        const command=readRenameCommand(action,body.command);
        const result=await rpc(auth.handle,routine,{target,view_key:action,command});
        try{return Response.json(readRenameReply(action,result,target,command),{headers});}
        catch{return deny('RESULT_UNKNOWN',503);}
      }
      const body=exact(raw,['siteId','slug','action']);
      const slug=normalizeSlug(body.slug);
      if(body.siteId!==target)return deny('BUSINESS_DENIED',403);
      if(!slug||!['check','reserve'].includes(body.action))return deny('INVALID_INPUT',400);
      const result=reservation(await rpc(auth.handle,routine,{target,view_key:body.action,command:{slug}}),body.action==='check');
      if(body.action==='reserve'&&result.slug!==slug)return deny('RESULT_UNKNOWN',503);
      return Response.json(result,{headers});
    }
    if(view==='details'||view==='review'){
      const input=view==='review'?readReviewInput(await readDraftCommand(request,4096),target,persistent,pilot?.selfPublish):null;
      let command=input;
      if(managed&&input){
        if(pilot&&(pilot.general?!normalizeSlug(input.slug):input.slug!=='xiangsongfei'))return deny('BUSINESS_DENIED',403);
        const source=await managedTextSource(target,()=>rpc(auth.handle,routine,{target,view_key:'source',command:null}));
        // Only the server may attach the basis. The DB re-reads the material
        // and checks every revision at review and again at commit.
        const basis={introduction:source.introduction.revision,
          sections:Object.fromEntries(source.sections.map(row=>[row.section,row.revision]))};
        command=Object.assign({},input,{basis});
      }
      const reply=await rpc(auth.handle,routine,{target,view_key:view,command});
      try{
        if(pilot?.general){
          if(input)return Response.json(readTextReview(reply,target,input,siteHost(input.slug)),{headers});
          if(pilot.selfPublish){
            const result=readSelfDetails(reply,target);
            if(opted&&result.reservation?.state==='reserved'&&result.reservation.slug){
              const info=await rpc(auth.handle,routine,{target,view_key:'release-info',command:null});
              result.releaseInfo=checkedReleaseStatus(info,result.reservation.slug,result.revision);
            }
            return Response.json(result,{headers});
          }
          const {reservation:raw,publishing,...details}=reply;
          const owned=reservation(raw);
          if(typeof publishing!=='boolean'||(details.slug!==null&&details.slug!==owned.slug))return deny('INVALID_RESPONSE',503);
          const state=readTextStatus(details,target,true,owned.slug?siteHost(owned.slug):'');
          return Response.json({...state,reservation:owned,publishing:publishing&&pilot.publishing&&owned.state==='verified'},{headers});
        }
        return Response.json(input?readTextReview(reply,target,input,pilot?ownerHost:undefined):readTextStatus(reply,target,persistent,pilot?ownerHost:undefined),{headers});
      }catch{return deny('J6_RELEASE_UNAVAILABLE',503);}
    }
    let command:null|Record<string,unknown>=null;
    if(view!=='status'){
      const raw=await readDraftCommand(request,4096);
      const confirm=pilot?.general&&(view==='submit'||pilot.selfPublish&&view==='receipt')&&(raw as {action?:unknown})?.action==='publish';
      if(confirm&&!pilot?.publishing)return deny('NOT_FOUND',404);
      const {siteId,confirmation,...input}=exact(raw,
        ['siteId','action','sourceVersionId','publicationRevision','requestId',...(confirm?['confirmation']:[])]);
      if(siteId!==target)return deny('BUSINESS_DENIED',403);
      command=readReleaseCommand(input);
      if(confirm){
        try{
          const validate=pilot.selfPublish?publicConsent:confirmedVersion;
          command={...command,confirmation:validate(confirmation,input.sourceVersionId)};
        }
        catch{return deny('INVALID_INPUT',400);}
      }
    }
    const images=imageService(env,target)&&await accountFiles(env,auth.uid);
    if(images&&view==='submit'&&command?.action==='publish'){
      const catalog=await readCurrentOwnerCatalog(env,auth);
      if(catalog.siteId!==target)return deny('BUSINESS_DENIED',403);
      await mediaEvent(env,'prepare',{site:target,requestId:command.requestId,version:command.publicationRevision,refs:catalog.references});
    }
    const body={target,view_key:view,command};
    const reply=await rpc(auth.handle,routine,body);
    try{
      if(pilot?.selfPublish&&view==='status')return Response.json(readSelfStatus(reply,target),{headers});
      const checked=command&&'confirmation' in command?{...body,command:Object.fromEntries(Object.entries(command).filter(([key])=>key!=='confirmation'))}:body;
      const result=readReleaseReply(reply,readReleaseCall(checked),production);
      if(images&&command&&'receipt' in result&&result.state==='confirmed'){
        const refs=command.action==='publish'?(await readCurrentOwnerCatalog(env,auth)).references:{};
        await mediaEvent(env,'commit',{site:target,action:command.action,receipt:result.receipt,refs});
      }
      return Response.json(result,{headers});
    }catch{return deny('J6_RELEASE_UNAVAILABLE',503);}
  }catch(error){
    return Response.json({code:error instanceof BusinessError?error.code:'J6_RELEASE_UNAVAILABLE'},
      {status:error instanceof BusinessError?error.status:503,headers});
  }
}
