import {workspaceOrigin} from '../workspace-origin.ts';
import {managedPublishing} from './managed-publishing.ts';
import {managedMode,managedOrigin,managedTransport} from './managed-product.ts';
import {TARGET,type UsersEnv} from '../config.ts';
import {uuid,exact} from '../business/protocol.mjs';
import {privateTextHistoryMode} from '../history/v41-contract.ts';

// One dedicated private service. This name is an mTLS authority, never a
// public fetch destination. A mixed deployment must not fall back to a pilot.
export const productOrigin='https://cv-private-text.internal';
export const productMode='account-text-v1';
export function productSelected(env:UsersEnv){
  return env.USERS_MODE==='s5-private'||env.USERS_MODE==='isolated'&&env.USERS_S5_MANAGED_MODE!==undefined||env.USERS_MODE==='production' &&
    (env.USERS_PRODUCT_TEXT_MODE!==undefined||env.USERS_PRODUCT_TEXT_RPC!==undefined||env.USERS_PRODUCT_RPC_SECRET!==undefined);
}

export function productText(env:UsersEnv,{ownerAi=false,history=false,ownerFiles=false,ownerFileHistory=false,profile}:{profile?:"png-v2";ownerAi?:boolean;history?:boolean;ownerFiles?:boolean;ownerFileHistory?:boolean}={}){
  if(env.USERS_MODE!=='production'){
    if(ownerAi||history||ownerFiles||ownerFileHistory)return;
    return managedPublishing(env);
  }
  if(!productSelected(env)||
    env.USERS_PROJECT_REF!==TARGET||!workspaceOrigin(env)||
    env.USERS_SUPABASE_URL!=='https://'+TARGET+'.supabase.co'||env.USERS_CURRENT_PASSWORD_POLICY!=='ON')return;
  if([env.USERS_OWNER_TEXT_AUDIENCE,env.USERS_OWNER_QUALIFICATION_HANDOFF_MODE,
    env.USERS_OWNER_QUALIFICATION_HANDOFF,env.USERS_OWNER_QUALIFICATION_ACTIVITY_MODE,
    env.USERS_OWNER_SITE_SETUP_MODE,env.USERS_OWNER_SITE_SETUP_RPC,env.USERS_OWNER_DRAFT_TEXT_RPC,
    env.USERS_INTRODUCTION_MODE,env.USERS_RESUME_TEXT_MODE,env.USERS_TEXT_RECOVERY_KEY,
    env.USERS_RESUME_TEXT_PREVIEW_MODE].some(v=>v!==undefined))return;
  if(env.USERS_PRODUCT_TEXT_MODE===managedMode){
    const secret=env.USERS_PRODUCT_RPC_SECRET,publishable=env.USERS_PUBLISHABLE_KEY;
    if(env.USERS_PRODUCT_TEXT_RPC!==undefined||typeof secret!=='string'||!/^[a-f0-9]{64}$/.test(secret)||
      !publishable?.startsWith('sb_publishable_')||env.USERS_INTRODUCTION_RPC!==undefined||
      env.USERS_RESUME_TEXT_RPC!==undefined||Object.keys(env).some(k=>
        /^USERS_(V5_|STAGING_|CONTROLLED_)/.test(k)&&env[k as keyof UsersEnv]!==undefined))return;
    // The shared repository calls this fetch-only interface "mtls". The managed
    // implementation uses HTTPS plus a signed request, never a client certificate.
    return {endpoint:managedOrigin,mtls:managedTransport(publishable,secret,{ownerAi,profile,history:history&&env.USERS_PRIVATE_TEXT_HISTORY===privateTextHistoryMode,ownerFiles,ownerFileHistory:ownerFiles&&ownerFileHistory})};
  }
  if(ownerAi||history||ownerFiles||env.USERS_PRODUCT_TEXT_MODE!==productMode||env.USERS_PRODUCT_RPC_SECRET!==undefined||
    typeof env.USERS_PRODUCT_TEXT_RPC?.fetch!=='function')return;
  return {endpoint:productOrigin,mtls:env.USERS_PRODUCT_TEXT_RPC};
}

// Called once after verified password login. Never use a GET, refresh or OTP
// session to create a workspace. Only the database can choose the UID and SID.
export async function prepareProductWorkspace(env:UsersEnv,token:unknown,signal:AbortSignal){
  const product=productText(env);
  if(!product||signal.aborted||typeof token!=='string'||token.length>16384||
    !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))return false;
  try{
    const deadline=AbortSignal.any([signal,AbortSignal.timeout(4500)]);
    const response=await product.mtls.fetch(product.endpoint+'/rpc/prepare_private_workspace',{
      signal:deadline,method:'POST',redirect:'manual',headers:{Authorization:'Bearer '+token,
        'Content-Type':'application/json'},body:'{}'});
    if(response.status!==200||response.redirected||deadline.aborted) return false;
    const result=exact(await response.json(),['siteId']);
    return !deadline.aborted&&uuid(result.siteId);
  }catch{return false;} // Account authentication survives an unconfirmed workspace.
}
