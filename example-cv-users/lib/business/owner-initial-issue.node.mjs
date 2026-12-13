import {v5Scope} from '../v5-target.ts';
import {checkServerIdentity} from 'node:tls';
import {TARGET} from '../config.ts';
import {businessBinding} from './binding.mjs';
import {boundAccountContext} from './identity.mjs';
import {ownerQualificationOrigin} from './owner-qualification-contract.mjs';
import {stagingCandidateScope} from '../staging-candidate.ts';
import {deny,exact,grantBytes,hex,proofBytes,sha256,uuid,validateProof} from './protocol.mjs';
import {verifySecurityEnvelope} from './r3-verifier.mjs';

const registerSQL='SELECT site_private.register_business_ticket($1::jsonb) AS registered';

async function untilAbort(operation,signal){
  signal.throwIfAborted();
  let stop;
  const aborted=new Promise((_,reject)=>{
    stop=()=>reject(signal.reason);
    signal.addEventListener('abort',stop,{once:true});
  });
  try{return await Promise.race([operation(),aborted]);}
  finally{signal.removeEventListener('abort',stop);}
}

async function registerOnce(proof,scope,{Client,credentials,timeoutMs},assertFresh,signal){
  const deadline=AbortSignal.any([signal,AbortSignal.timeout(timeoutMs)]);
  const tls=exact(await untilAbort(credentials,deadline),['ca','cert','key']);
  if(![tls.ca,tls.cert,tls.key].every(value=>typeof value==='string'&&value.length))deny('NOT_CONFIGURED',503);
  assertFresh();
  deadline.throwIfAborted();
  const host=scope.registrarHost;
  let verified=false;
  const client=new Client({host,port:5432,database:'postgres',user:'ecv_s3_registration_login',
    password:()=>deny('REGISTRAR_UNAVAILABLE',503),ssl:{...tls,minVersion:'TLSv1.2',servername:host,
      rejectUnauthorized:true,checkServerIdentity(name,certificate){
        verified=false;
        if(name!==host||certificate?.subjectaltname!=='DNS:'+host)return Error('REGISTRAR_PEER_MISMATCH');
        const error=checkServerIdentity(name,certificate);
        verified=!error;
        return error;
      }},options:'-c search_path=pg_catalog',connectionTimeoutMillis:timeoutMs,query_timeout:timeoutMs,
    statement_timeout:timeoutMs,application_name:'owner-password-ticket-registrar'});
  try{
    await untilAbort(()=>client.connect(),deadline);
    assertFresh();
    if(!verified)throw Error('REGISTRAR_UNAVAILABLE');
    const result=await untilAbort(()=>client.query(registerSQL,[JSON.stringify(proof)]),deadline);
    if(result?.command!=='SELECT'||result.rowCount!==1||result.rows?.length!==1||result.rows[0]?.registered!==true){
      throw Error('REGISTRATION_UNKNOWN');
    }
  }finally{
    await untilAbort(()=>client.end(),AbortSignal.timeout(timeoutMs));
  }
}

function validKey(key,plan,now){
  const mac=key?.macKey;
  return key?.project===plan.project&&key.id===plan.key_id&&key.revoked===false&&
    [key.notBefore,key.signUntil,key.verifyUntil].every(Number.isSafeInteger)&&
    0<=key.notBefore&&key.notBefore<=now&&now<key.signUntil&&key.signUntil<=key.verifyUntil&&
    mac?.type==='secret'&&!mac.extractable&&mac.algorithm.name==='HMAC'&&mac.algorithm.hash.name==='SHA-256'&&
    mac.algorithm.length===256&&mac.usages.includes('sign');
}

// The service ingress supplies the one-time attestation only after verifying
// its pinned Worker peer and that request's live password session.
export function createOwnerInitialIssueDispatcher({enabled=false,binding,registrar,phaseOneRegistration,lookupSigningKey,lookupKey,
  takeLoginAttestation,clock=()=>Math.floor(Date.now()/1000),stagingCandidate=false}={}){
  const scope=businessBinding(binding);
  const timeoutMs=registrar?.timeoutMs??3000;
  const validScope=stagingCandidate===true ? stagingCandidateScope(scope,'qualification')&&typeof phaseOneRegistration==='function' :
    v5Scope(scope,'qualification') ? typeof phaseOneRegistration==='function' :
    scope?.testOnly===false&&scope.project===TARGET&&scope.privateOrigin===ownerQualificationOrigin&&
    scope.authIssuer==='https://'+TARGET+'.supabase.co/auth/v1';
  if(enabled!==true||!validScope||
    (phaseOneRegistration===undefined ? typeof registrar?.Client!=='function'||typeof registrar.credentials!=='function' :
      typeof phaseOneRegistration!=='function'||registrar!==undefined)||
    !Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>5000||
    typeof lookupSigningKey!=='function'||typeof lookupKey!=='function'||
    typeof takeLoginAttestation!=='function'||typeof clock!=='function')deny('NOT_CONFIGURED',503);
  const registration=registrar&&Object.freeze({Client:registrar.Client,credentials:registrar.credentials.bind(registrar),timeoutMs});

  return async function dispatchIssue(event,signal){
    if(event?.kind!=='login'||!takeLoginAttestation(event)||typeof event.reserveIntent!=='function'||
      typeof event.applyInitialProof!=='function'||typeof event.readReceipt!=='function')deny();
    const {identity,handle,assertFreshLogin}=event;
    const who=boundAccountContext(handle,identity,scope.authIssuer);
    const assertFresh=()=>{
      signal.throwIfAborted();
      assertFreshLogin();
    };
    assertFresh();
    const reservation=await event.reserveIntent();
    assertFresh();
    if(reservation?.state==='existing'){
      if(uuid(reservation.proofId)&&await event.readReceipt(reservation.proofId)==='applied')return;
      deny('QUALIFICATION_ISSUE_UNCONFIRMED',503);
    }

    exact(reservation,['state','validFrom','expiresAt','plan']);
    const {plan}=reservation;
    exact(plan,['project','action','uid','session_id','epoch','proof_id','key_id']);
    if(reservation.state!=='claimed'||plan.project!==scope.project||plan.action!=='issue'||
      plan.uid!==who.uid||plan.session_id!==who.session_id||plan.epoch!==event.epoch||!uuid(plan.proof_id)||
      !Number.isSafeInteger(reservation.validFrom)||!Number.isSafeInteger(reservation.expiresAt)||
      reservation.validFrom<1||reservation.expiresAt<=reservation.validFrom||
      reservation.expiresAt-reservation.validFrom>60)deny();

    const key=await untilAbort(()=>lookupSigningKey(plan.key_id),signal);
    assertFresh();
    const now=clock();
    if(!Number.isSafeInteger(now)||now<reservation.validFrom||now>=reservation.expiresAt||!validKey(key,plan,now))deny();
    const proof={...plan,version:1,purpose:'business',event:'password-login',issued_at:now,
      expires_at:Math.min(reservation.expiresAt,key.verifyUntil),payload_digest:''};
    proof.payload_digest=await sha256(grantBytes(proof));
    validateProof(proof,scope.project);
    assertFresh();
    const signature=hex(await crypto.subtle.sign('HMAC',key.macKey,proofBytes(proof)));
    assertFresh();
    const verified=await verifySecurityEnvelope('issue',handle,{proof,signature},{enabled:true,binding,identity,clock,
      lookupKey:(id)=>untilAbort(()=>lookupKey(id),signal)});
    assertFresh();

    const assertProofLive=()=>{
      assertFresh();
      if(clock()>=verified.expires_at)deny();
    };
    try{
      if(phaseOneRegistration)await phaseOneRegistration({proof:verified,signature},{identity,handle,assertProofLive},signal);
      else await registerOnce(verified,scope,registration,assertProofLive,signal);
      assertProofLive();
      const result=exact(await event.applyInitialProof(verified),['grant_id','status','expires_at']);
      if(!uuid(result.grant_id)||result.status!=='active'||typeof result.expires_at!=='string'||
        !Number.isFinite(Date.parse(result.expires_at)))throw Error('QUALIFICATION_ISSUE_UNCONFIRMED');
    }catch{
      if(!signal.aborted&&await event.readReceipt(plan.proof_id)==='applied')return;
      deny('QUALIFICATION_ISSUE_UNCONFIRMED',503);
    }
  };
}
