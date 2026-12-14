// Review-only composition. No entry point imports this file. In particular these
// records are not UsersEnv, live business bindings or a permission to dispatch.
import {TARGET} from './config.ts';
import {exact} from './business/protocol.mjs';
import {ownerQualificationPaths} from './business/owner-qualification-contract.mjs';
import {readOwnerSetupCall,readOwnerSetupReply,type SetupCall} from './site/owner-setup-contract.ts';
import {ownerTextPolicies} from './site/owner-text-contract.ts';

const services=['qualification','setup','text'] as const;
type Service=typeof services[number];
type Peer={origin:string;certificateSha256:string};
type Pins={
  organizationId:string;accountId:string;recoveryNamespace:string;
  project:string;appOrigin:string;serverVersionNum:number;
  peers:Record<Service,Peer>;
};
type Readback=Pins&{
  worker:string;projectName:string;authOrigin:string;issuer:string;jwks:string;databaseHost:string;
};
const worker='example-cv-users-staging';
const projectName='example-cv-goal-c-staging';
const socketPath='/run/ecv-staging-api/rpc/postgrest.sock';
const profile='goal_c_r3_api';
const bindings={
  qualification:'USERS_STAGING_QUALIFICATION_MTLS',
  setup:'USERS_STAGING_SETUP_MTLS',
  text:'USERS_STAGING_TEXT_MTLS',
} as const;

function requireMatch(condition:boolean):asserts condition {
  if(!condition)throw Error('HOSTED_STAGING_MISMATCH');
}

function hostname(origin:string){
  requireMatch(typeof origin==='string');
  const url=new URL(origin);
  const labels=url.hostname.split('.');
  requireMatch(url.protocol==='https:'&&url.origin===origin&&url.port===''&&
    labels.length>=3&&labels.slice(0,-2).includes('staging')&&url.hostname.length<=253&&
    labels.every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))&&
    /^[a-z]{2,63}$/.test(labels.at(-1)!)&&!url.hostname.endsWith('.invalid'));
  return url.hostname;
}

// The private service alone would own this policy. The browser cannot choose
// either a target or a routine. Do not extend the Phase 1 status-only RPC.
export const hostedSetupPolicy=Object.freeze({
  routine:'staging_workspace_setup',
  readCall:readOwnerSetupCall,
  readReply:(value:unknown,call:SetupCall)=>readOwnerSetupReply(value,call,true),
  requestLimit:2048,responseLimit:1024,
});

// Pins must come from independent review, never from the platform observation.
// Even a perfect match only produces an inert draft for the next review.
export function composeClosedStaging(pins:Pins|null,observed:Readback){
  requireMatch(pins!==null);
  const common=['organizationId','accountId','recoveryNamespace','project','appOrigin','serverVersionNum','peers'];
  exact(pins,common);
  exact(observed,[...common,'worker','projectName',
    'authOrigin','issuer','jwks','databaseHost']);
  const {organizationId,accountId,recoveryNamespace,project,appOrigin,serverVersionNum}=pins;
  requireMatch(typeof organizationId==='string'&&/^[a-z]{20}$/.test(organizationId)&&
    observed.organizationId===organizationId&&observed.accountId===accountId&&
    observed.recoveryNamespace===recoveryNamespace&&accountId!==recoveryNamespace&&
    [accountId,recoveryNamespace].every(id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id)));
  requireMatch(typeof project==='string'&&/^[a-z]{20}$/.test(project)&&project!==TARGET&&
    observed.project===project&&observed.projectName===projectName&&observed.worker===worker&&
    observed.appOrigin===appOrigin&&observed.serverVersionNum===serverVersionNum&&
    (serverVersionNum===170011||serverVersionNum===170012));
  const authOrigin='https://'+project+'.supabase.co';
  const issuer=authOrigin+'/auth/v1';
  const jwks=issuer+'/.well-known/jwks.json';
  const databaseHost='db.'+project+'.supabase.co';
  requireMatch(observed.authOrigin===authOrigin&&observed.issuer===issuer&&observed.jwks===jwks&&
    observed.databaseHost===databaseHost);
  const hosts=new Set([hostname(appOrigin)]);
  const certificates=new Set<string>();
  exact(pins.peers,services);
  exact(observed.peers,services);
  const channels=services.map(service=>{
    const pin=pins.peers[service],peer=observed.peers[service];
    exact(pin,['origin','certificateSha256']);
    exact(peer,['origin','certificateSha256']);
    const {origin,certificateSha256}=pin;
    const host=hostname(origin);
    requireMatch(peer.origin===origin&&peer.certificateSha256===certificateSha256&&
      typeof certificateSha256==='string'&&/^[a-f0-9]{64}$/.test(certificateSha256)&&
      !hosts.has(host)&&!certificates.has(certificateSha256));
    hosts.add(host);
    certificates.add(certificateSha256);
    // Node receivers compare X509Certificate.fingerprint256, not raw hex.
    const trustedFingerprint=certificateSha256.toUpperCase().match(/../g)!.join(':');
    return Object.freeze({service,binding:bindings[service],origin,certificateSha256,trustedFingerprint});
  });
  return Object.freeze({
    enabled:false,accountId,recoveryNamespace,worker,organizationId,project,appOrigin,authOrigin,issuer,jwks,
    channels:Object.freeze(channels),
    database:Object.freeze({databaseHost,serverVersionNum,sslmode:'verify-full',socketPath,profile}),
    qualification:Object.freeze({login:ownerQualificationPaths.login,loginOnly:true,
      activityEnabled:false,preparePrivateWorkspace:true}),
    setup:hostedSetupPolicy,
    text:Object.freeze(ownerTextPolicies.map(policy=>Object.freeze({...policy}))),
  });
}
