import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID,X509Certificate} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {request} from 'node:https';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {test} from 'node:test';
import {TARGET} from '../lib/config.ts';
import {createBusinessBinding} from '../lib/business/binding.mjs';
import {boundAccountContext,withCredential} from '../lib/business/identity.mjs';
import {ownerQualificationOrigin,ownerQualificationPaths} from '../lib/business/owner-qualification-contract.mjs';
import {createOwnerQualificationIngress,createOwnerQualificationIngressServer} from
  '../lib/business/owner-qualification-ingress.node.mjs';

const origin=ownerQualificationOrigin;
const host=new URL(origin).host;
const issuer='https://'+TARGET+'.supabase.co/auth/v1';
const peer='AA:'+('AA:'.repeat(30))+'AA';
const bearer='verified.fixture.jwt';
const binding=createBusinessBinding({project:TARGET,authIssuer:issuer,privateOrigin:origin,
  registrarHost:'registrar.internal.example-cv.com'});
const passwordAt=2_000_000_000;
const signal=()=>new AbortController().signal;

function fixture(overrides={}){
  const claims={iss:issuer,sub:randomUUID(),session_id:randomUUID(),role:'authenticated',
    aud:'authenticated',is_anonymous:false,iat:passwordAt,exp:passwordAt+3600,
    amr:[{method:'password',timestamp:passwordAt}]};
  const user={id:claims.sub,email_confirmed_at:'2033-05-18T03:33:20.000Z',is_anonymous:false};
  const bootstrap={state:'eligible',uid:claims.sub,sessionId:claims.session_id,epoch:'9'};
  const renewal={state:'due',uid:claims.sub,sessionId:claims.session_id,epoch:'9',grantId:randomUUID(),
    keyId:'owner-runtime',expiresAt:(passwordAt+1490)*1000};
  const receipt={state:'unknown'};
  const intent={state:'claimed',proofId:randomUUID(),uid:claims.sub,sessionId:claims.session_id,epoch:'9',
    keyId:'owner-runtime',validFrom:passwordAt,expiresAt:passwordAt+59};
  const applyResult={grant_id:renewal.grantId,status:'active',expires_at:new Date((passwordAt+3000)*1000).toISOString()};
  const simulation={};
  const workspace={siteId:randomUUID()};
  const reads=[];
  const written=[];
  let now=passwordAt;
  let authReads=0;
  const options={enabled:true,binding,trustedFingerprint:peer,clock:()=>now,auth:{
    async getClaims(token){assert.equal(token,bearer);authReads++;return {data:{claims}};},
    async getUser(token){assert.equal(token,bearer);return {data:{user}};},
  },openUnixRequest(connection,receive){
    const request=new EventEmitter();
    request.end=body=>{
      reads.push({connection,body});
      if(connection.path==='/rpc/apply_business_grant'&&simulation.loseApply){
        receipt.state='applied';
        request.emit('error',Error('synthetic response loss after commit'));
        return;
      }
      const response={
        '/rpc/prepare_owner_qualification':bootstrap,
        '/rpc/prepare_owner_workspace':simulation.workspaceUnconfirmed?{siteId:null}:workspace,
        '/rpc/read_owner_renewal_context':renewal,
        '/rpc/record_owner_activity':{state:'active'},
        '/rpc/read_owner_qualification_receipt':receipt,
        '/rpc/reserve_owner_qualification_intent':intent,
        '/rpc/apply_business_grant':applyResult,
      }[connection.path];
      assert.ok(response);
      const reply=Readable.from([Buffer.from(JSON.stringify(response))]);
      reply.complete=true;
      reply.statusCode=200;
      reply.headers={'content-type':'application/json; charset=utf-8'};
      receive(reply);
    };
    return request;
  },async dispatch(input){
    const {handle,identity,...event}=input;
    assert.equal(withCredential(handle,value=>value),bearer);
    const who=boundAccountContext(handle,identity,issuer);
    written.push({...event,...who});
  },...overrides};
  return {options,claims,user,bootstrap,renewal,receipt,intent,simulation,reads,written,authReads:()=>authReads,time:value=>{now=value;}};
}

function inbound(kind='login',{extra=[],body=[],complete=true}={}){
  return Object.assign(Readable.from(body),{
    rawHeaders:['host',host,'authorization','Bearer '+bearer,'content-length','0',...extra],
    method:'POST',url:ownerQualificationPaths[kind],complete,
  });
}

test('the same native password event obtains the same dispatch key and its SQL epoch',async()=>{
  const f=fixture();
  const handle=createOwnerQualificationIngress(f.options);
  assert.deepEqual(await handle(inbound(),peer,signal()),{status:204});
  assert.deepEqual(await handle(inbound(),peer,signal()),{status:204});
  assert.equal(f.reads.length,2);
  assert.equal(f.reads[0].connection.path,'/rpc/prepare_owner_qualification');
  assert.equal(f.reads[0].connection.headers.Authorization,'Bearer '+bearer);
  assert.equal(f.reads[0].connection.headers['Content-Profile'],'site_api');
  assert.equal(f.reads[0].body,'{}');
  assert.equal(f.written[0].eventKey,f.written[1].eventKey);
  assert.equal(f.written[0].epoch,9);
  assert.equal(f.written[0].uid,f.claims.sub);
  assert.equal(f.written[0].session_id,f.claims.session_id);
  f.time(passwordAt+1200);
  f.claims.iat=passwordAt+1200;
  assert.deepEqual(await handle(inbound('refresh'),peer,signal()),{status:204});
  assert.equal(f.written[2].kind,'refresh');
  assert.notEqual(f.written[2].eventKey,f.written[0].eventKey);
  assert.equal(f.written[2].epoch,9);
  assert.equal(f.written[2].grantId,f.renewal.grantId);
  assert.equal(f.reads[2].connection.path,'/rpc/read_owner_renewal_context');
  assert.deepEqual(await handle(inbound(),peer,signal()),{status:403});
});

test('private workspace preparation follows successful fresh password qualification',async()=>{
  const f=fixture();
  const handle=createOwnerQualificationIngress({...f.options,preparePrivateWorkspace:true});
  assert.deepEqual(await handle(inbound(),peer,signal()),{status:204});
  assert.equal(f.written.length,1);
  assert.deepEqual(f.reads.map(r=>r.connection.path),['/rpc/prepare_owner_qualification','/rpc/prepare_owner_workspace']);
  assert.equal(f.reads[1].body,'{}');
  assert.equal(f.reads[1].connection.headers.Authorization,'Bearer '+bearer);

  const rejected=fixture();
  const denied=createOwnerQualificationIngress({...rejected.options,preparePrivateWorkspace:true,
    async dispatch(){throw Error('QUALIFICATION_APPLY_UNCONFIRMED');},
  });
  assert.deepEqual(await denied(inbound(),peer,signal()),{status:503});
  assert.deepEqual(rejected.reads.map(r=>r.connection.path),['/rpc/prepare_owner_qualification']);
});

test('unconfirmed workspace preparation fails and a retry uses the same qualification event',async()=>{
  const f=fixture();
  const handle=createOwnerQualificationIngress({...f.options,preparePrivateWorkspace:true});
  f.simulation.workspaceUnconfirmed=true;
  assert.deepEqual(await handle(inbound(),peer,signal()),{status:503});
  f.simulation.workspaceUnconfirmed=false;
  assert.deepEqual(await handle(inbound(),peer,signal()),{status:204});
  assert.equal(f.written.length,2);
  assert.equal(f.written[0].eventKey,f.written[1].eventKey);
  assert.deepEqual(f.reads.map(r=>r.connection.path),[
    '/rpc/prepare_owner_qualification','/rpc/prepare_owner_workspace',
    '/rpc/prepare_owner_qualification','/rpc/prepare_owner_workspace',
  ]);
});

test('Phase 1 uses the confined schema, denies renewal and resolves a lost reply by the same Proof',async()=>{
  const f=fixture();
  const key={id:f.intent.keyId,project:TARGET,revoked:false,notBefore:passwordAt-1,
    signUntil:passwordAt+100,verifyUntil:passwordAt+120,macKey:await crypto.subtle.generateKey(
      {name:'HMAC',hash:'SHA-256',length:256},false,['sign'])};
  const registered=[];
  const handle=createOwnerQualificationIngress({...f.options,phaseOne:true,preparePrivateWorkspace:true,
    initial:{enabled:true,lookupSigningKey:()=>key,lookupKey:()=>key,async phaseOneRegistration(envelope){
      registered.push(envelope.proof.proof_id);
    }},
  });
  assert.deepEqual(await handle(inbound('refresh'),peer,signal()),{status:403});
  assert.equal(f.reads.length,0);
  f.simulation.loseApply=true;
  assert.deepEqual(await handle(inbound(),peer,signal()),{status:204});
  assert.deepEqual(registered,[f.intent.proofId]);
  assert.deepEqual(f.reads.map(r=>r.connection.path),[
    '/rpc/prepare_owner_qualification','/rpc/reserve_owner_qualification_intent','/rpc/apply_business_grant',
    '/rpc/read_owner_qualification_receipt','/rpc/prepare_owner_workspace',
  ]);
  assert.ok(f.reads.every(r=>r.connection.headers['Content-Profile']==='goal_c_r3_api'));
  assert.deepEqual(JSON.parse(f.reads[3].body),{original_proof_id:f.intent.proofId});
});

test('refresh dispatch is scoped to the existing Grant and its original expiry',async()=>{
  const f=fixture();
  const handle=createOwnerQualificationIngress(f.options);
  f.time(passwordAt+1200);
  f.claims.iat=passwordAt+1200;
  assert.deepEqual(await handle(inbound('refresh'),peer,signal()),{status:204});
  f.claims.iat+=1;
  f.time(f.claims.iat);
  assert.deepEqual(await handle(inbound('refresh'),peer,signal()),{status:204});
  assert.equal(f.written[1].eventKey,f.written[0].eventKey);
  f.renewal.expiresAt+=(1000*30);
  assert.deepEqual(await handle(inbound('refresh'),peer,signal()),{status:204});
  assert.notEqual(f.written[1].eventKey,f.written[2].eventKey);
  f.renewal.expiresAt=f.claims.iat*1000;
  assert.deepEqual(await handle(inbound('refresh'),peer,signal()),{status:503});
  f.renewal.expiresAt=(f.claims.iat+120)*1000;
  f.renewal.sessionId=randomUUID();
  assert.deepEqual(await handle(inbound('refresh'),peer,signal()),{status:503});
  Object.keys(f.renewal).forEach(name=>{delete f.renewal[name];});
  f.renewal.state='current';
  assert.deepEqual(await handle(inbound('refresh'),peer,signal()),{status:204});
  f.renewal.state='password_required';
  assert.deepEqual(await handle(inbound('refresh'),peer,signal()),{status:403});
  assert.equal(f.written.length,3);
});

test('workspace activity accepts an older live password JWT only for the original Grant',async()=>{
  const f=fixture();
  const handle=createOwnerQualificationIngress(f.options);
  f.time(passwordAt+1200);
  assert.deepEqual(await handle(inbound('refresh'),peer,signal()),{status:403});
  assert.deepEqual(await handle(inbound('activity'),peer,signal()),{status:204});
  assert.equal(f.reads[0].connection.path,'/rpc/read_owner_renewal_context');
  assert.equal(f.written[0].kind,'refresh');
  f.claims.iat=passwordAt+1200;
  assert.deepEqual(await handle(inbound('refresh'),peer,signal()),{status:204});
  assert.equal(f.written[0].eventKey,f.written[1].eventKey);
  f.time(f.claims.exp);
  assert.deepEqual(await handle(inbound('activity'),peer,signal()),{status:403});
  assert.equal(f.reads.length,2);
});

test('dispatch reconciles the original proof through the native identity and bounded receipt contract',async()=>{
  const f=fixture();
  const proofId=randomUUID();
  let saved;
  const controller=new AbortController();
  const handle=createOwnerQualificationIngress({...f.options,async dispatch(event){
    saved=event.readReceipt;
    for(const state of ['unknown','registered','applied']){
      f.receipt.state=state;
      assert.equal(await saved(proofId),state);
    }
    await assert.rejects(saved('different account'),/PROOF_ID_INVALID/);
    f.receipt.extra='private metadata';
    await assert.rejects(saved(proofId));
  }});
  assert.deepEqual(await handle(inbound(),peer,controller.signal),{status:204});
  const receiptReads=f.reads.slice(1);
  assert.equal(receiptReads.length,4);
  for(const {connection,body} of receiptReads){
    assert.equal(connection.path,'/rpc/read_owner_qualification_receipt');
    assert.equal(connection.headers.Authorization,'Bearer '+bearer);
    assert.deepEqual(JSON.parse(body),{original_proof_id:proofId});
    assert.equal(Number(connection.headers['Content-Length']),Buffer.byteLength(body));
  }
  controller.abort();
  await assert.rejects(saved(proofId));
  assert.equal(f.reads.length,5);
});

test('the protected executor gets a signing window only from a matching native reservation',async()=>{
  const f=fixture();
  const proofId=f.intent.proofId;
  let expectedEvent;
  const handle=createOwnerQualificationIngress({...f.options,async dispatch(event){
    expectedEvent=event.eventKey;
    assert.deepEqual(await event.reserveIntent(),{state:'claimed',validFrom:passwordAt,expiresAt:passwordAt+59,
      plan:{project:TARGET,action:'issue',uid:f.claims.sub,session_id:f.claims.session_id,
        epoch:9,proof_id:proofId,key_id:'owner-runtime'}});
    f.intent.sessionId=randomUUID();
    await assert.rejects(event.reserveIntent(),/ACTOR_MISMATCH/);
    f.intent.sessionId=f.claims.session_id;
    f.intent.expiresAt=passwordAt+61;
    await assert.rejects(event.reserveIntent(),/INTENT_UNKNOWN/);
    for(const field of Object.keys(f.intent))delete f.intent[field];
    Object.assign(f.intent,{state:'existing',proofId});
    assert.deepEqual(await event.reserveIntent(),{state:'existing',proofId});
  }});
  assert.deepEqual(await handle(inbound(),peer,signal()),{status:204});
  for(const {connection,body} of f.reads.slice(1)){
    assert.equal(connection.path,'/rpc/reserve_owner_qualification_intent');
    assert.equal(connection.headers.Authorization,'Bearer '+bearer);
    assert.deepEqual(JSON.parse(body),{event_action:'issue',expected_event_key:expectedEvent});
  }
});

test('the configured ingress executes an ordinary renewal through the original R3 signer and native RPC',async()=>{
  const f=fixture();
  const renewalAt=passwordAt+1400;
  f.time(renewalAt);
  f.intent.validFrom=renewalAt;
  f.intent.expiresAt=renewalAt+50;
  const key={id:f.renewal.keyId,project:TARGET,revoked:false,notBefore:passwordAt,
    signUntil:renewalAt+300,verifyUntil:renewalAt+360,macKey:await crypto.subtle.generateKey(
      {name:'HMAC',hash:'SHA-256',length:256},false,['sign'])};
  let registered;
  const handle=createOwnerQualificationIngress({...f.options,renewal:{
    enabled:true,
    lookupKey:async()=>key,
    lookupSigningKey:async()=>key,
    registrar:{Client:class{
      constructor(config){this.config=config;}
      async connect(){
        const {host,ssl}=this.config;
        assert.equal(ssl.checkServerIdentity(host,{subjectaltname:'DNS:'+host}),undefined);
      }
      async query(sql,[payload]){
        assert.equal(sql,'SELECT site_private.register_business_ticket($1::jsonb) AS registered');
        registered=JSON.parse(payload);
        return {command:'SELECT',rowCount:1,rows:[{registered:true}]};
      }
      async end(){}
    },async credentials(){return {ca:'fixture',cert:'fixture',key:'fixture'};}},
  }});
  assert.deepEqual(await handle(inbound('activity'),peer,signal()),{status:204});
  assert.deepEqual(f.written,[]);
  assert.equal(registered.proof_id,f.intent.proofId);
  assert.equal(registered.action,'renew');
  assert.equal(f.reads.at(-1).connection.path,'/rpc/apply_business_grant');
  assert.deepEqual(JSON.parse(f.reads.at(-1).body),{envelope:{proof:registered}});
});

async function initialFixture(mode='normal'){
  const f=fixture();
  const effects={signed:0,credentials:0,registered:[],closed:0};
  const key={id:f.intent.keyId,project:TARGET,revoked:false,notBefore:passwordAt-10,
    signUntil:passwordAt+110,verifyUntil:passwordAt+250,macKey:await crypto.subtle.generateKey(
      {name:'HMAC',hash:'SHA-256',length:256},false,['sign'])};
  const different={...key,macKey:await crypto.subtle.generateKey(
    {name:'HMAC',hash:'SHA-256',length:256},false,['sign'])};
  const configured={enabled:true,
    async lookupSigningKey(){
      effects.signed++;
      if(mode==='stale-login')f.time(passwordAt+61);
      return key;
    },
    async lookupKey(){return mode==='bad-signature'?different:key;},
    registrar:{Client:class{
      constructor(config){
        assert.equal(config.user,'ecv_s3_registration_login');
        assert.equal(config.database,'postgres');
        assert.equal(config.ssl.rejectUnauthorized,true);
        this.config=config;
      }
      async connect(){
        const {host,ssl}=this.config;
        const error=ssl.checkServerIdentity(host,{subjectaltname:'DNS:'+(mode==='wrong-peer'?'other.invalid':host)});
        if(error)throw error;
      }
      async query(sql,[payload]){
        assert.equal(sql,'SELECT site_private.register_business_ticket($1::jsonb) AS registered');
        effects.registered.push(JSON.parse(payload));
        if(mode==='lost-registration'){
          f.receipt.state='registered';
          throw Error('synthetic reply loss after registration');
        }
        return {command:'SELECT',rowCount:1,rows:[{registered:true}]};
      }
      async end(){effects.closed++;}
    },async credentials(){
      effects.credentials++;
      return {ca:'fixture CA',cert:'fixture cert',key:'fixture key'};
    }},
  };
  if(mode==='lost-apply')f.simulation.loseApply=true;
  const proofId=f.intent.proofId;
  const retry=()=>{
    for(const key of Object.keys(f.intent))delete f.intent[key];
    Object.assign(f.intent,{state:'existing',proofId});
  };
  return {f,effects,retry,proofId,handle:createOwnerQualificationIngress({...f.options,initial:configured})};
}

test('fresh mTLS login executes initial issue once and reads the original Proof on replay',async()=>{
  const {f,handle,effects,retry,proofId}=await initialFixture();
  assert.deepEqual(await handle(inbound(),peer,signal()),{status:204});
  const register=effects.registered[0];
  assert.ok(register);
  assert.deepEqual([register.proof_id,register.action,register.event,register.uid,register.session_id],
    [proofId,'issue','password-login',f.claims.sub,f.claims.session_id]);
  assert.equal(f.reads.at(-1).connection.path,'/rpc/apply_business_grant');
  assert.equal(f.reads.at(-1).connection.headers.Authorization,'Bearer '+bearer);
  assert.deepEqual(JSON.parse(f.reads.at(-1).body),{envelope:{proof:register}});
  assert.deepEqual(f.written,[]);
  f.receipt.state='applied';
  retry();
  assert.deepEqual(await handle(inbound(),peer,signal()),{status:204});
  assert.equal(effects.credentials,1);
  assert.equal(effects.signed,1);
  assert.equal(effects.closed,1);
  assert.equal(effects.registered.length,1);
  assert.deepEqual(JSON.parse(f.reads.at(-1).body),{original_proof_id:proofId});
});

test('initial issue checks its own login attestation, independent key and mTLS registrar peer',async()=>{
  for(const [mode,status] of [['bad-signature',403],['wrong-peer',503],['stale-login',403]]){
    const {f,handle,effects}=await initialFixture(mode);
    assert.deepEqual(await handle(inbound(),peer,signal()),{status});
    assert.equal(effects.registered.length,0);
    assert.ok(!f.reads.some(row=>row.connection.path==='/rpc/apply_business_grant'));
    assert.equal(effects.credentials,mode==='wrong-peer'?1:0);
  }
  const {f,handle,effects}=await initialFixture();
  assert.deepEqual(await handle(inbound(),'BB',signal()),{status:403});
  f.claims.amr.push({method:'token_refresh',timestamp:passwordAt});
  assert.deepEqual(await handle(inbound(),peer,signal()),{status:403});
  assert.equal(effects.signed,0);
  assert.deepEqual(f.reads,[]);
});

test('registration and commit response loss use the original Proof without repeating the mutation',async()=>{
  for(const [mode,status,applyAttempts] of [['lost-registration',503,0],['lost-apply',204,1]]){
    const {f,handle,effects,retry,proofId}=await initialFixture(mode);
    assert.deepEqual(await handle(inbound(),peer,signal()),{status});
    retry();
    assert.deepEqual(await handle(inbound(),peer,signal()),{status});
    assert.equal(effects.registered.length,1);
    assert.equal(f.reads.filter(row=>row.connection.path==='/rpc/apply_business_grant').length,applyAttempts);
    const receipts=f.reads.filter(row=>row.connection.path==='/rpc/read_owner_qualification_receipt');
    assert.deepEqual(receipts.map(row=>JSON.parse(row.body)),Array(2).fill({original_proof_id:proofId}));
  }
});

test('recovery, wrong project, inactive Auth and changed SQL subject never reach dispatch',async()=>{
  for(const mutate of [
    f=>{f.claims.amr.push({method:'recovery',timestamp:passwordAt});},
    f=>{f.claims.amr=[{method:'otp',timestamp:passwordAt}];},
    f=>{f.claims.amr.push({method:'token_refresh',timestamp:passwordAt});},
    f=>{f.claims.amr[0].timestamp=passwordAt+1;},
    f=>{f.claims.iss='https://other.supabase.co/auth/v1';},
    f=>{f.claims.client_id='third-party';},
    f=>{f.user.email_confirmed_at=null;},
    f=>{f.user.banned_until='2099-01-01T00:00:00.000Z';},
    f=>{f.user.id=randomUUID();},
    f=>{f.time(passwordAt+61);},
  ]){
    const f=fixture();
    mutate(f);
    assert.deepEqual(await createOwnerQualificationIngress(f.options)(inbound(),peer,signal()),{status:403});
    assert.deepEqual(f.reads,[]);
    assert.deepEqual(f.written,[]);
  }
  for(const altered of [{sessionId:randomUUID()},{epoch:'9007199254740992'},{uid:randomUUID()}]){
    const f=fixture();
    Object.assign(f.bootstrap,altered);
    assert.deepEqual(await createOwnerQualificationIngress(f.options)(inbound(),peer,signal()),{status:503});
    assert.deepEqual(f.written,[]);
  }
});

test('request framing and peer failures are rejected before Auth or SQL',async()=>{
  const f=fixture();
  const handle=createOwnerQualificationIngress(f.options);
  assert.throws(()=>createOwnerQualificationIngress({...f.options,enabled:false}),/NOT_CONFIGURED/);
  for(const req of [
    inbound('login',{extra:['cookie','x=secret']}),
    inbound('login',{extra:['authorization','Bearer forged.fixture.jwt']}),
    inbound('login',{extra:['transfer-encoding','chunked']}),
    inbound('login',{body:[Buffer.from('nonempty')]}),
    inbound('login',{complete:false}),
  ])assert.deepEqual(await handle(req,peer,signal()),{status:403});
  assert.deepEqual(await handle(inbound(),'BB',signal()),{status:403});
  assert.deepEqual(await handle(Object.assign(inbound(),{url:'/after-password-login?login=1'}),peer,signal()),{status:404});
  const aborted=AbortSignal.abort();
  assert.deepEqual(await handle(inbound(),peer,aborted),{status:503});
  assert.equal(f.authReads(),0);
  assert.deepEqual(f.reads,[]);
});

function material(root,name,extension){
  const key=join(root,name+'.key'),cert=join(root,name+'.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1',
    '-subj','/CN='+name,'-keyout',key,'-out',cert,'-addext',extension],{stdio:'ignore',timeout:10_000});
  return {key:readFileSync(key,'utf8'),cert:readFileSync(cert,'utf8')};
}

test('the mTLS listener accepts the pinned Worker only and returns no identity in the response',
  {timeout:20_000},async t=>{
    const root=mkdtempSync(join(tmpdir(),'ecv-owner-qualification-'));
    t.after(()=>rmSync(root,{recursive:true,force:true}));
    const serverTls=material(root,'receiver','subjectAltName=DNS:'+host);
    const clientTls=material(root,'worker','extendedKeyUsage=clientAuth');
    const alternate=material(root,'other-worker','extendedKeyUsage=clientAuth');
    const f=fixture({trustedFingerprint:new X509Certificate(clientTls.cert).fingerprint256});
    const server=createOwnerQualificationIngressServer({...f.options,tls:{...serverTls,ca:[clientTls.cert,alternate.cert].join('\n')}});
    t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const send=credentials=>new Promise((resolve,reject)=>{
      const req=request({hostname:'127.0.0.1',port:server.address().port,path:ownerQualificationPaths.login,
        method:'POST',...credentials,ca:serverTls.cert,agent:false,headers:{Host:host,
          Authorization:'Bearer '+bearer,'Content-Length':'0'}},async res=>{
        const chunks=[];
        for await(const chunk of res)chunks.push(chunk);
        resolve({status:res.statusCode,body:Buffer.concat(chunks).toString()});
      });
      req.once('error',reject);
      req.end();
    });
    await assert.rejects(send({}));
    assert.deepEqual(await send(alternate),{status:403,body:''});
    assert.deepEqual(await send(clientTls),{status:204,body:''});
    assert.equal(f.written.length,1);
  });

test('Phase 1 activity is opt-in and only touches the existing qualified Session',async()=>{
  const f=fixture();
  const options={...f.options,phaseOne:true,preparePrivateWorkspace:true,
    initial:{enabled:true,lookupSigningKey:()=>{throw Error('unexpected signing')},
      lookupKey:()=>{throw Error('unexpected verification')},phaseOneRegistration:()=>{throw Error('unexpected registration')}}};
  assert.equal((await createOwnerQualificationIngress(options)(inbound('activity'),peer,signal())).status,403);
  const handle=createOwnerQualificationIngress({...options,phaseOneActivity:true});
  assert.equal((await handle(inbound('activity'),peer,signal())).status,204);
  assert.deepEqual(f.reads.map(({connection})=>[connection.path,connection.headers['Content-Profile']]),
    [['/rpc/record_owner_activity','goal_c_r3_api']]);
  assert.equal((await handle(inbound('refresh'),peer,signal())).status,403);
  assert.equal((await handle(inbound('activity'),'wrong',signal())).status,403);
});
