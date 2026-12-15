import {directHost,bindHostedIdentity,type HostedIdentity} from './hosted-identity.ts';
import {bindVpc,businessService,ingressCutoff,type BusinessVpc} from './v5-vpc.ts';
import type {UsersEnv} from './config.ts';
import {composeClosedStaging} from './hosted-staging-offline.ts';
import {approval} from './v5-approval.ts';

type Composition=Parameters<typeof composeClosedStaging>;
export type V5Decision={
  identity?:HostedIdentity;
  vpc?:BusinessVpc;
  pins:NonNullable<Composition[0]>; observed:Composition[1];
  platformAcl:boolean;cluster:string; caSha256:string; jwksSha256:string; publishableKey:string;
  createdAt:number; expiresAt:number;
};
type Channel='qualification'|'setup'|'text';
const digest=/^[a-f0-9]{64}$/;

export function buildV5Target(input:V5Decision) {
  const {platformAcl,cluster,caSha256,jwksSha256,publishableKey,createdAt,expiresAt}=input;
  const draft=composeClosedStaging(input.pins,input.observed);
  if(typeof platformAcl!=='boolean'||typeof cluster!=='string'||typeof publishableKey!=='string'||
      draft.organizationId!=='hwrahfowwsmukqccyybf'||directHost(draft.project)!==draft.database.databaseHost||
      !/^[A-Za-z0-9_.-]{1,63}$/.test(cluster)||
      ![caSha256,jwksSha256].every(v=>typeof v==='string'&&digest.test(v))||
      !/^sb_publishable_[a-zA-Z0-9_-]{24,}$/.test(publishableKey)||
      !Number.isSafeInteger(createdAt)||!Number.isSafeInteger(expiresAt)||createdAt<=0||
      expiresAt<=createdAt||expiresAt-createdAt>86400000)throw Error('V5_BINDING_DENIED');
  // Legacy named clusters keep their original contract. Never fall back on failed evidence.
  if(input.identity===undefined&&!cluster.includes(draft.project))throw Error('V5_BINDING_DENIED');
  const native=input.identity===undefined?undefined:bindHostedIdentity({
    organizationId:draft.organizationId,project:draft.project,projectName:'example-cv-goal-c-staging',
    databaseHost:draft.database.databaseHost,serverVersionNum:draft.database.serverVersionNum,
    caSha256,cluster,createdAt,expiresAt
  },input.identity);
  const channel=(service:Channel)=>draft.channels.find(row=>row.service===service)!;
  return Object.freeze({...draft,native,vpc:input.vpc===undefined?undefined:bindVpc(draft,input.vpc),platformAcl,cluster,caSha256,jwksSha256,publishableKey,createdAt,expiresAt,
    qualificationChannel:channel('qualification'),setupChannel:channel('setup'),textChannel:channel('text')});
}

let pinned:ReturnType<typeof buildV5Target>|undefined;
export function v5Target(){
  if(!approval)throw Error('V5_NOT_APPROVED');
  pinned??=buildV5Target(approval);
  const now=Date.now();
  if(now<pinned.createdAt||now>=pinned.expiresAt)throw Error('V5_WINDOW_CLOSED');
  return pinned;
}

export function v5Scope(scope:{testOnly:boolean;project:string;authIssuer:string;registrarHost:string;socketPath:string;privateOrigin:string}|undefined,channel:Channel){
  if(!approval||!scope||scope.testOnly!==false)return false;
  const t=v5Target();
  return scope.project===t.project&&scope.authIssuer===t.issuer&&scope.registrarHost===t.database.databaseHost&&
    scope.socketPath===t.database.socketPath&&scope.privateOrigin===t.channels.find(c=>c.service===channel)?.origin;
}

const workerKeys=new Set(['USERS_MODE','USERS_PROJECT_REF','USERS_APP_ORIGIN','USERS_SUPABASE_URL',
  'USERS_PUBLISHABLE_KEY','USERS_RECOVERY_STATE']);
const vpcKeys=new Set([...workerKeys,'USERS_V5_BUSINESS_WINDOW','USERS_V5_QUALIFICATION_VPC','USERS_V5_SETUP_VPC','USERS_V5_TEXT_VPC']);
const directKeys=new Set([...workerKeys,'USERS_STAGING_QUALIFICATION_MTLS',
  'USERS_STAGING_SETUP_MTLS','USERS_STAGING_TEXT_MTLS']);
export function v5Worker(env:UsersEnv){
  if(env.USERS_MODE!=='hosted-staging-v5')return;
  const target=v5Target();
  const keys=target.vpc?vpcKeys:directKeys;
  const [qualification,setup,text]=target.vpc?
    [env.USERS_V5_QUALIFICATION_VPC,env.USERS_V5_SETUP_VPC,env.USERS_V5_TEXT_VPC]:
    [env.USERS_STAGING_QUALIFICATION_MTLS,env.USERS_STAGING_SETUP_MTLS,env.USERS_STAGING_TEXT_MTLS];
  if(env.USERS_PROJECT_REF!==target.project||env.USERS_APP_ORIGIN!==target.appOrigin||
     env.USERS_SUPABASE_URL!==target.authOrigin||env.USERS_PUBLISHABLE_KEY!==target.publishableKey||
     Object.keys(env).some(k=>k.startsWith('USERS_')&&!keys.has(k))||
     !env.USERS_RECOVERY_STATE||typeof qualification?.fetch!=='function'||typeof setup?.fetch!=='function'||
     typeof text?.fetch!=='function'||new Set([qualification,setup,text]).size!==3)throw Error('V5_WORKER_DENIED');
  if(target.vpc){
    const close=ingressCutoff(target,env.USERS_V5_BUSINESS_WINDOW);
    return {target,qualification:businessService(target,'qualification',qualification,close),
      setup:businessService(target,'setup',setup,close),text:businessService(target,'text',text,close)};
  }
  return {target,qualification,setup,text};
}
