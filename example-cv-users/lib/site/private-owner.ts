import {committedHistoryActions,isCommittedHistoryAction,readHistoryCommand} from '../publication/committed-history';
// V60 compatibility is isolated from workspace admission. The trusted auth
// adapter verifies the account, and every target is resolved from its own
// product session and checked independently by the signed database RPC.
import {isLifecycle,lifecycleActions,checkedChoice} from '../publication/address-release.ts';
import {isRenameAction,readRenameCommand,renameActions} from '../publication/address-rename';
import {decodeJwt} from 'jose';
import {productionBuild} from '../production-build.ts';
import {normalizeSlug,publicationNotice,publicConsent} from '../publication/workspace-site.ts';
import {configuration,digest,TARGET,usesOwnerText,type UsersEnv} from '../config.ts';
import {exact,uuid} from '../business/protocol.mjs';
import {businessBinding,createBusinessBinding} from '../business/binding.mjs';
import {createS36RpcTransport} from '../business/s36-rpc-transport.mjs';
import type {Session} from '../auth/session';
import {authorizeDraft,introductionService} from './introduction-server';
import {managedMode,managedSigner,readManagedResult} from './managed-product.ts';
import {productText} from './product-text.ts';

export const ownerHost='xiangsongfei.sites.example-cv.com';
const v70Fields=new Set(['USERS_APP_ORIGIN','USERS_CURRENT_PASSWORD_POLICY','USERS_MODE','USERS_PROJECT_REF',
  'USERS_RECOVERY_STATE','USERS_SUPABASE_URL','USERS_AI_AUDIENCE','USERS_AI_INLINE_FAST','USERS_AI_MODE',
  'USERS_PRIVATE_TEXT_HISTORY','USERS_PRODUCT_TEXT_MODE','USERS_OWNER_AI_OPENAI_KEY','USERS_PRODUCT_RPC_SECRET',
  'USERS_PUBLISHABLE_KEY','USERS_S5_OWNER_PIN','USERS_S5_SITE_MODE','USERS_S5_PUBLISH_MODE']);
// General S5 may coexist with the exact native ordinary file binding pair.
// No history, shares, alternate file adapter or pilot binding is admitted here.
const ordinaryFileFields=new Set(['USERS_OWNER_FILE_MANAGED_MODE','USERS_PRIVATE_FILE_R2']);
const unavailable=()=>Response.json({code:'RESULT_UNKNOWN'},{status:503});
export const ownerPin=(uid:string)=>digest(TARGET+'\0private-review-v1\0'+uid);

export function privateOwnerBindings(env:UsersEnv){
  const general=env.USERS_S5_SITE_MODE==='workspace-v1'&&env.USERS_S5_OWNER_PIN===undefined;
  const selfPublish=general&&env.USERS_S5_PUBLISH_MODE==='self-publish-v1';
  const publishing=selfPublish||general&&env.USERS_S5_PUBLISH_MODE==='confirmed-v1';
  const fields=selfPublish&&managedRecruitmentStages(env).length>0?recruitmentFields:v70Fields;
  // A live build cannot select the expired one-person trial. The old
  // contract remains exercisable only by the existing offline regression.
  const prior=!productionBuild&&env.USERS_S5_SITE_MODE===undefined&&typeof env.USERS_S5_OWNER_PIN==='string'&&
    /^[0-9a-f]{64}$/.test(env.USERS_S5_OWNER_PIN);
  const ordinaryFiles=general&&env.USERS_OWNER_FILE_MANAGED_MODE==='v41-native-r2-v1'&&
    typeof env.USERS_PRIVATE_FILE_R2?.get==='function'&&typeof env.USERS_PRIVATE_FILE_R2?.put==='function';
  if(env.USERS_MODE!=='production'||env.USERS_PROJECT_REF!==TARGET||env.USERS_PRODUCT_TEXT_MODE!==managedMode||
    (!general&&!prior)||(!publishing&&env.USERS_S5_PUBLISH_MODE!==undefined)||
    Object.keys(env).some(k=>k.startsWith('USERS_')&&!fields.has(k)&&!(ordinaryFiles&&ordinaryFileFields.has(k)))||!productText(env))return;
  return {general,selfPublish,publishing,prior,ordinaryFiles};
}

export function privateOwner(env:UsersEnv){
  const profile=privateOwnerBindings(env);
  if(!profile)return;
  const {general,selfPublish,publishing,prior}=profile;
  const {url:endpoint,key}=configuration(env);
  const eligible=async(uid:string)=>uuid(uid)&&await usesOwnerText(env,uid)&&
    (general||prior&&await ownerPin(uid)===env.USERS_S5_OWNER_PIN);
  const sign=managedSigner(env.USERS_PRODUCT_RPC_SECRET!);
  const mtls:Pick<Fetcher,'fetch'>={async fetch(input,init){
    try{
      const op=input===endpoint+'/rpc/s5_appearance'?'s5_appearance':input===endpoint+'/rpc/s5_release'?'s5_release':null;
      const headers=new Headers(init?.headers),auth=headers.get('authorization');
      if(!op||!auth||!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(auth)||auth.length>16384||
        init?.method!=='POST'||!init.signal||init.redirect!=='manual'||typeof init.body!=='string'||
        headers.has('cookie')||headers.get('content-type')!=='application/json'||new TextEncoder().encode(init.body).length>4096)
        return unavailable();
      const release=op==='s5_release';
      const args=exact(JSON.parse(init.body),['target',release?'view_key':'action','command']);
      if(!uuid(args.target)||!(release?['source','status','details','review','receipt',...(general?['check','reserve','admission']:[]),...(selfPublish?[...renameActions,...committedHistoryActions,...lifecycleActions]:[]),
          ...(general&&(publishing||args.command?.action==='withdraw')?['submit']:[])].includes(args.view_key):
        ['save','receipt','read'].includes(args.action))||args.view_key==='review'&&
        (general?!normalizeSlug(args.command?.slug):args.command?.slug!=='xiangsongfei'))
        return unavailable();
      if(release&&isCommittedHistoryAction(args.view_key)){if(!selfPublish)return unavailable();readHistoryCommand(args.view_key,args.command);}
      if(release&&isLifecycle(args.view_key)){
        if(!selfPublish||args.target!==(env as UsersEnv&{ECV_ADDRESS_RELEASE_SITE?:string}).ECV_ADDRESS_RELEASE_SITE)return unavailable();
        checkedChoice(args.view_key,args.command);
      }
      if(release&&isRenameAction(args.view_key)){if(!selfPublish)return unavailable();readRenameCommand(args.view_key,args.command);}
      if(release&&args.view_key==='review'&&args.command?.purpose!==undefined&&
        (!selfPublish||args.command.purpose!==publicationNotice))return unavailable();
      if(selfPublish&&release&&['submit','receipt'].includes(args.view_key)&&args.command?.action==='publish')
        publicConsent(args.command.confirmation,args.command.sourceVersionId);
      const {sub,session_id,iat,iss,aud,role}=decodeJwt(auth.slice(7));
      if(!sub||args.view_key==='admission'&&args.target!==sub||!await eligible(sub)||!uuid(session_id)||!Number.isSafeInteger(iat)||
        iss!==endpoint+'/auth/v1'||aud!=='authenticated'||role!=='authenticated')return unavailable();
      const payload=JSON.stringify({v:1,project:TARGET,uid:sub,sid:session_id,iat,at:Math.floor(Date.now()/1000),
        nonce:crypto.randomUUID(),op,args});
      const proof=await sign(payload);
      init.signal.throwIfAborted();
      const result=await fetch(endpoint+'/rest/v1/rpc/ecv_s5_owner_v1',{method:'POST',redirect:'manual',signal:init.signal,
        headers:{apikey:key,Authorization:auth,'Content-Type':'application/json','Accept-Profile':'public','Content-Profile':'public'},
        body:JSON.stringify({payload,proof})});
      const value=await readManagedResult(result,result.status===200?(['source','review','history-detail'].includes(args.view_key)?2_000_000:args.view_key==='history-list'?32768:4096):4096);
      if(result.status===200)return Response.json(value);
      if(value?.code==='42501'&&[401,403].includes(result.status))return Response.json({code:'42501'},{status:403});
      if(value?.code==='PT429'&&result.status===429)return Response.json({code:'PT429'},{status:429});
      if((value?.code==='22023'&&result.status===400)||(value?.code==='PT409'&&result.status===409))
        return Response.json({code:value.code},{status:result.status});
      return unavailable();
    }catch{return unavailable();}
  }};
  return {endpoint,mtls,eligible,general,publishing,selfPublish};
}

// Failed or expired S5 admission must leave the existing product usable.
export async function privateDashboard(env:UsersEnv,session:Session,uid:string,scope:string){
  try{
    const owner=privateOwner(env);
    if(!owner||!await owner.eligible(uid))return false;
    const auth=await authorizeDraft(env,session);
    if(auth.uid!==uid||auth.scope!==scope)return false;
    if(owner.general)return await workspaceAdmission(owner,auth);
    const target=await introductionService(env,auth).mine(auth.handle);
    if(!target)return false;
    const settings={project:auth.project,authIssuer:auth.authIssuer,privateOrigin:owner.endpoint,
      registrarHost:new URL(owner.endpoint).hostname,testOnly:false};
    const rpc=createS36RpcTransport({scope:businessBinding(createBusinessBinding(settings)),project:auth.project,
      enabled:true,endpoint:owner.endpoint,identity:auth.identity,mtls:owner.mtls,timeoutMs:4500,
      rpcResponseLimit:()=>4096,checkRpc(name:string,input:unknown){
        const row=exact(input,['target','view_key','command']);
        if(name!=='s5_release'||row.target!==target||row.view_key!=='status'||row.command!==null)throw Error('invalid scope');
      }});
    const status=await rpc(auth.handle,'s5_release',{target,view_key:'status',command:null});
    return status?.siteId===target&&Number.isSafeInteger(status.revision)&&status.revision>=0&&
      (status.revision===0?status.snapshotId===null&&status.verifiedOrigin===null:owner.general&&
       (status.snapshotId===null||uuid(status.snapshotId)));
  }catch{return false;}
}

export async function workspaceAdmission(owner:NonNullable<ReturnType<typeof privateOwner>>,auth:Awaited<ReturnType<typeof authorizeDraft>>){
  if(!owner.general||!await owner.eligible(auth.uid))return false;
  const settings={project:auth.project,authIssuer:auth.authIssuer,privateOrigin:owner.endpoint,
    registrarHost:new URL(owner.endpoint).hostname,testOnly:false};
  const rpc=createS36RpcTransport({scope:businessBinding(createBusinessBinding(settings)),project:auth.project,
    enabled:true,endpoint:owner.endpoint,identity:auth.identity,mtls:owner.mtls,timeoutMs:4500,
    rpcResponseLimit:()=>512,checkRpc(name:string,input:unknown){
      const row=exact(input,['target','view_key','command']);
      if(name!=='s5_release'||row.target!==auth.uid||row.view_key!=='admission'||row.command!==null)throw Error('invalid scope');
    }});
  const data=exact(await rpc(auth.handle,'s5_release',{target:auth.uid,view_key:'admission',command:null}),['siteId','admitted']);
  return data.admitted===true&&uuid(data.siteId);
}

// Preserve the exact V70 profile. The optional member read is a separate
// capability, never a substitute for the validated recruitment stages.
declare const __ECV_TEST_COMPOSITION__:boolean;
// Opt-in test build AND a separate synthetic runtime profile. Never part of
// a normal artifact. Keep all existing per-request checks and pause rules.
// Opt-in ordinary composition. Does not add history, sharing, a pilot or task access.
import {additionalOwners} from '../assets/gallery-pilots.mjs';
import {inFilePilot} from './file-pilot';
type PilotEnv=UsersEnv & {ECV_FILE_WORKSPACE?:string;ECV_FILE_TEST_DIGEST?:string};
export function pilotSelected(env:PilotEnv){
 return env.ECV_FILE_WORKSPACE==='private-pilot-v1'||Object.hasOwn(env,'ECV_FILE_TEST_DIGEST');
}
// A separate restricted mode. Losing the account binding never promotes the pilot to general access.
export async function accountFiles(env:PilotEnv,uid:string|undefined){
 if(!pilotSelected(env))return true;
 const target=env.ECV_FILE_TEST_DIGEST;
 if(env.ECV_FILE_WORKSPACE!=='private-pilot-v1'||!ordinaryPair(env)||!uid||!uuid(uid))return false;
 const subject=await digest('file-pilot-v1:'+uid);
 return inFilePilot(target,subject)||additionalOwners(env).some(owner=>owner.ownerDigest===subject);
}
export function ordinaryPair(env:UsersEnv & {USERS_RECRUITMENT_STAGES?:string;ECV_FILE_WORKSPACE?:string}){
 return productionBuild&&(env.ECV_FILE_WORKSPACE==='owner-recruit-v1'||env.ECV_FILE_WORKSPACE==='private-pilot-v1')&&
  !Object.hasOwn(env,'ECV_TEST_PAIR')&&!Object.hasOwn(env,'USERS_S5_OWNER_PIN')&&
  env.USERS_MODE==='production'&&env.USERS_PROJECT_REF===TARGET&&
  env.USERS_RECRUITMENT_STAGES==='8,9,10,11,12,13'&&!Object.hasOwn(env,'USERS_RECRUITMENT_TASK_ACCESS')&&
  env.USERS_S5_SITE_MODE==='workspace-v1'&&env.USERS_S5_PUBLISH_MODE==='self-publish-v1'&&
  env.USERS_OWNER_FILE_MANAGED_MODE==='v41-native-r2-v1'&&typeof env.USERS_PRIVATE_FILE_R2?.get==='function'&&
  typeof env.USERS_PRIVATE_FILE_R2?.put==='function';
}
export function syntheticPair(env:UsersEnv & {USERS_RECRUITMENT_STAGES?:string}){
 return typeof __ECV_TEST_COMPOSITION__!=='undefined'&&__ECV_TEST_COMPOSITION__&&
  (env as UsersEnv & {ECV_TEST_PAIR?:string}).ECV_TEST_PAIR==='local-p325'&&
  env.USERS_RECRUITMENT_STAGES==='8,9,10,11,12,13'&&!Object.hasOwn(env,'USERS_RECRUITMENT_TASK_ACCESS')&&
  env.USERS_S5_SITE_MODE==='workspace-v1'&&env.USERS_S5_PUBLISH_MODE==='self-publish-v1'&&
  env.USERS_OWNER_FILE_MANAGED_MODE==='v41-native-r2-v1'&&typeof env.USERS_PRIVATE_FILE_R2?.get==='function'&&
  typeof env.USERS_PRIVATE_FILE_R2?.put==='function';
}
const recruitmentFields=new Set([...v70Fields,'USERS_RECRUITMENT_STAGES','USERS_RECRUITMENT_TASK_ACCESS']);
export function managedRecruitmentStages(env:UsersEnv & {USERS_RECRUITMENT_STAGES?:string}):number[]{
  const config=env.USERS_RECRUITMENT_STAGES;
  if(!productionBuild||typeof config!=='string'||!/^([89]|1[0-3])(,([89]|1[0-3])){0,5}$/.test(config)||
    env.USERS_MODE!=='production'||env.USERS_PRODUCT_TEXT_MODE!==managedMode||
    env.USERS_S5_OWNER_PIN!==undefined||
    ((env.USERS_S5_SITE_MODE!==undefined||env.USERS_S5_PUBLISH_MODE!==undefined)&&
      (env.USERS_S5_SITE_MODE!=='workspace-v1'||env.USERS_S5_PUBLISH_MODE!=='self-publish-v1'))||
    Object.keys(env).some(k=>k.startsWith('USERS_')&&!recruitmentFields.has(k)&&!((ordinaryPair(env)||syntheticPair(env))&&ordinaryFileFields.has(k)))||
    !productText(env))return [];
  const stages=config.split(',').map(Number);
  return new Set(stages).size===stages.length?stages:[];
}
