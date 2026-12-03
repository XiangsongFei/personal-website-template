import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {TARGET} from '../lib/config.ts';
import {createBusinessBinding} from '../lib/business/binding.mjs';
import {createIdentityAdapter} from '../lib/business/identity.mjs';
import {ownerQualificationOrigin} from '../lib/business/owner-qualification-contract.mjs';
import {createOwnerRenewalDispatcher} from '../lib/business/owner-renewal-dispatch.node.mjs';

const now=2_000_000_000;
const clock=()=>now;
const authIssuer='https://'+TARGET+'.supabase.co/auth/v1';
const registrarHost='registrar.internal.example-cv.com';
const binding=createBusinessBinding({project:TARGET,authIssuer,registrarHost,privateOrigin:ownerQualificationOrigin});
const signal=()=>new AbortController().signal;

async function fixture(){
  const uid=randomUUID(),sid=randomUUID(),grantId=randomUUID(),proofId=randomUUID();
  const keyId='owner-current';
  const claims={iss:authIssuer,sub:uid,session_id:sid,role:'authenticated',aud:'authenticated',
    is_anonymous:false,exp:now+1600,amr:[{method:'password',timestamp:now-1600}]};
  const identity=createIdentityAdapter({issuer:authIssuer,clock,auth:{
    async getClaims(){return {data:{claims}};},
    async getUser(){return {data:{user:{id:uid,is_anonymous:false,email_confirmed_at:new Date(now*1000).toISOString()}}};},
  }});
  const handle=await identity.verifyAccount('synthetic.access.token');
  const key={id:keyId,project:TARGET,revoked:false,notBefore:now-5000,signUntil:now+3600,verifyUntil:now+7200,
    macKey:await crypto.subtle.importKey('raw',new Uint8Array(32).fill(0x7d),
      {name:'HMAC',hash:'SHA-256'},false,['sign'])};
  const plan=Object.freeze({project:TARGET,action:'renew',uid,session_id:sid,epoch:9,proof_id:proofId,key_id:keyId});
  const effects={registered:[],applied:[],receipts:[],credentialReads:0};
  let outcome='unknown',claimed=false,lost;
  const registrar={Client:class {
    constructor(options){this.options=options;}
    async connect(){
      assert.equal(this.options.user,'ecv_s3_registration_login');
      const error=this.options.ssl.checkServerIdentity(registrarHost,{subjectaltname:'DNS:'+registrarHost});
      if(error)throw error;
    }
    async end(){}
    async query(text,[payload]){
      assert.equal(text,'SELECT site_private.register_business_ticket($1::jsonb) AS registered');
      const proof=JSON.parse(payload);
      assert.equal(proof.proof_id,proofId);
      effects.registered.push(proof);
      outcome='registered';
      if(lost==='registration')throw Error('synthetic lost reply');
      return {command:'SELECT',rowCount:1,rows:[{registered:true}]};
    }
  },async credentials(){effects.credentialReads++;return {ca:'fixture',cert:'fixture',key:'fixture'};}};
  const event={kind:'refresh',identity,handle,epoch:9,grantId,keyId,async reserveIntent(){
    if(claimed)return {state:'existing',proofId};
    claimed=true;
    return {state:'claimed',plan,validFrom:now,expiresAt:now+55};
  },async readReceipt(requested){
    assert.equal(requested,proofId);
    effects.receipts.push(requested);
    return outcome;
  },async applyRenewalProof(proof){
    assert.deepEqual(proof,effects.registered[0]);
    effects.applied.push(proof);
    outcome='applied';
    if(lost==='application')throw Error('synthetic committed reply loss');
    return {grant_id:grantId,status:'active',expires_at:new Date((now+1800)*1000).toISOString()};
  }};
  const options={enabled:true,binding,clock,registrar,
    async lookupKey(id){assert.equal(id,keyId);return key;},
    async lookupSigningKey(id){assert.equal(id,keyId);return key;},
  };
  return {event,options,effects,plan,lose:value=>{lost=value;}};
}

test('the original R3 signer and registrar renew the same Grant once',async()=>{
  const f=await fixture();
  const run=createOwnerRenewalDispatcher(f.options);
  await run(f.event,signal());
  await run(f.event,signal());
  assert.equal(f.effects.registered.length,1);
  assert.equal(f.effects.applied.length,1);
  assert.equal(f.effects.receipts.length,1);
  assert.equal(f.effects.registered[0].action,'renew');
  assert.equal(f.effects.registered[0].expires_at,now+55);
});

test('an uncertain registration never reaches Grant apply, and a lost commit only reads its original Proof',async()=>{
  const lostRegistration=await fixture();
  lostRegistration.lose('registration');
  const register=createOwnerRenewalDispatcher(lostRegistration.options);
  for(let count=0;count<2;count++){
    await assert.rejects(register(lostRegistration.event,signal()),/QUALIFICATION_RENEWAL_UNCONFIRMED/);
  }
  assert.equal(lostRegistration.effects.registered.length,1);
  assert.equal(lostRegistration.effects.applied.length,0);
  assert.deepEqual(lostRegistration.effects.receipts,Array(2).fill(lostRegistration.plan.proof_id));

  const lostApplication=await fixture();
  lostApplication.lose('application');
  const apply=createOwnerRenewalDispatcher(lostApplication.options);
  await apply(lostApplication.event,signal());
  await apply(lostApplication.event,signal());
  assert.equal(lostApplication.effects.registered.length,1);
  assert.equal(lostApplication.effects.applied.length,1);
  assert.deepEqual(lostApplication.effects.receipts,Array(2).fill(lostApplication.plan.proof_id));
});

test('login, mismatched Proof plans and cancelled calls cannot reach the registrar',async()=>{
  const f=await fixture();
  assert.throws(()=>createOwnerRenewalDispatcher({...f.options,enabled:false}),/NOT_CONFIGURED/);
  const run=createOwnerRenewalDispatcher(f.options);
  await assert.rejects(run({...f.event,kind:'login'},signal()),/BUSINESS_DENIED/);
  await assert.rejects(run({...f.event,sessionId:randomUUID(),async reserveIntent(){
    return {state:'claimed',plan:{...f.plan,session_id:randomUUID()},validFrom:now,expiresAt:now+50};
  }},signal()),/BUSINESS_DENIED/);
  const interrupted=new AbortController();
  await assert.rejects(createOwnerRenewalDispatcher({...f.options,async lookupSigningKey(){
    interrupted.abort();
    return f.options.lookupSigningKey(f.event.keyId);
  }})(f.event,interrupted.signal),/QUALIFICATION_RENEWAL_UNCONFIRMED/);
  assert.equal(f.effects.credentialReads,0);
  assert.deepEqual(f.effects.registered,[]);
});
