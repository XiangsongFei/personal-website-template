import {TARGET} from '../config.ts';
import {businessBinding} from './binding.mjs';
import {boundAccountContext} from './identity.mjs';
import {ownerQualificationOrigin} from './owner-qualification-contract.mjs';
import {BusinessError,deny,exact,uuid} from './protocol.mjs';
import {ledgerName} from './r3-intent-ledger.mjs';
import {createR3Issuer,createRegisteredGrantService} from './r3-verifier.mjs';

// The exclusive claim is already durable in PostgreSQL. Present that claim to
// the existing R3 signer once, bound to its exact Proof plan and namespace.
function reservedIntentNamespace(project,reservation,signal){
  const {plan,validFrom,expiresAt}=reservation;
  let available=true;
  return {
    idFromName(name){return name;},
    get(name){
      return {async claimOnce(candidate){
        signal.throwIfAborted();
        if(!available||name!==ledgerName(project)||Object.keys(candidate).length!==Object.keys(plan).length||
          Object.keys(plan).some(name=>candidate[name]!==plan[name]))return false;
        available=false;
        return {proofId:plan.proof_id,validFrom,expiresAt};
      }};
    },
  };
}

export function createOwnerRenewalDispatcher({enabled=false,binding,registrar,lookupSigningKey,lookupKey,
  clock=()=>Math.floor(Date.now()/1000)}={}){
  const scope=businessBinding(binding);
  if(enabled!==true||scope?.testOnly!==false||scope.project!==TARGET||scope.privateOrigin!==ownerQualificationOrigin||
    scope.authIssuer!=='https://'+TARGET+'.supabase.co/auth/v1'||
    typeof registrar?.Client!=='function'||typeof registrar.credentials!=='function'||
    typeof lookupSigningKey!=='function'||typeof lookupKey!=='function'||typeof clock!=='function'){
    deny('NOT_CONFIGURED',503);
  }
  const {Client,timeoutMs}=registrar;
  const credentials=registrar.credentials.bind(registrar);

  return async function dispatchRenewal(event,signal){
    if(event?.kind!=='refresh'||!uuid(event.grantId)||typeof event.reserveIntent!=='function'||
      typeof event.readReceipt!=='function'||typeof event.applyRenewalProof!=='function')deny();
    const {identity,handle}=event;
    const who=boundAccountContext(handle,identity,scope.authIssuer);
    signal.throwIfAborted();
    const reservation=await event.reserveIntent();
    signal.throwIfAborted();
    if(reservation?.state==='existing'){
      if(uuid(reservation.proofId)&&await event.readReceipt(reservation.proofId)==='applied')return;
      deny('QUALIFICATION_RENEWAL_UNCONFIRMED',503);
    }

    exact(reservation,['state','validFrom','expiresAt','plan']);
    const {plan}=reservation;
    exact(plan,['project','action','uid','session_id','epoch','proof_id','key_id']);
    if(reservation.state!=='claimed'||plan.project!==scope.project||plan.action!=='renew'||
      plan.uid!==who.uid||plan.session_id!==who.session_id||plan.epoch!==event.epoch||
      plan.key_id!==event.keyId||!uuid(plan.proof_id))deny();
    const assertLive=async lookup=>{
      signal.throwIfAborted();
      const value=await lookup(plan.key_id);
      signal.throwIfAborted();
      return value;
    };
    const guardedRegistrar={
      // Keep the original registrar's TLS verification and one-query contract.
      Client:class {
        constructor(options){this.client=new Client(options);}
        connect(){signal.throwIfAborted();return this.client.connect();}
        query(...args){signal.throwIfAborted();return this.client.query(...args);}
        end(){return this.client.end();}
      },
      credentials:async()=>{signal.throwIfAborted();return credentials();},
      timeoutMs,
    };
    const repository={async grant(account,ticket){
      if(account!==handle)deny();
      signal.throwIfAborted();
      const result=await event.applyRenewalProof(ticket.proof);
      exact(result,['grant_id','status','expires_at']);
      if(result.grant_id!==event.grantId||result.status!=='active')deny();
      return result;
    }};
    const verifier=createRegisteredGrantService({enabled:true,binding,project:scope.project,identity,
      lookupKey:()=>assertLive(lookupKey),registrar:guardedRegistrar,repository,clock});
    const issuer=createR3Issuer({enabled:true,binding,project:scope.project,identity,intent:plan,
      intentNamespace:reservedIntentNamespace(scope.project,reservation,signal),
      lookupSigningKey:()=>assertLive(lookupSigningKey),verifier,clock});
    try{await issuer.renew(handle);}
    catch(error){
      if(signal.aborted)deny('QUALIFICATION_RENEWAL_UNCONFIRMED',503);
      if(error instanceof BusinessError&&['REGISTRATION_UNKNOWN','COMMIT_UNKNOWN','TICKET_CONFLICT'].includes(error.code)&&
        await event.readReceipt(plan.proof_id)==='applied')return;
      deny('QUALIFICATION_RENEWAL_UNCONFIRMED',503);
    }
  };
}
