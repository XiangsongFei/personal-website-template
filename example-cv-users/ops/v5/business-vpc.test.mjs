// Local only. Test TLS on OS-assigned loopback ports. No Worker upload or database.
import test,{mock,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash,X509Certificate} from 'node:crypto';
import {createServer,connect} from 'node:tls';
import {once} from 'node:events';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {registerHooks} from 'node:module';
import {realAuthority,TEST_KEY,TEST_PASSWORD} from '../../tests/auth-fixture.mjs';

const dir=mkdtempSync(join(tmpdir(),'v5-business-'));
after(()=>rmSync(dir,{recursive:true}));
const sha=x=>createHash('sha256').update(x).digest('hex');
const read=name=>readFileSync(join(dir,name),'utf8');
const ssl=(...args)=>execFileSync('openssl',args,{cwd:dir,stdio:'pipe',timeout:5000});
const channels=['qualification','setup','text'];
const project='z'.repeat(20),authOrigin='https://'+project+'.supabase.co',issuer=authOrigin+'/auth/v1';
const appOrigin='https://app.v5.staging.example-cv.com',email='test@example.invalid';
const pins={organizationId:'hwrahfowwsmukqccyybf',accountId:'c'.repeat(32),recoveryNamespace:'d'.repeat(32),
  serverVersionNum:170012,project,appOrigin,peers:{}};
const vpc={accessIssuer:'https://fixture.cloudflareaccess.com',tunnelId:randomUUID(),aud:sha('fixture'),ownerHash:sha(email),routes:{}};
const observation={account:pins.accountId,worker:'example-cv-users-staging',project,recoveryNamespace:pins.recoveryNamespace,
  recovery:{namespace:pins.recoveryNamespace,worker:'example-cv-users-staging',className:'RecoveryState',
    storage:'sqlite',migrationTag:'users-v1'},
  services:{},certificates:{},receivers:{},access:{worker:'example-cv-users-staging',origin:appOrigin,issuer:vpc.accessIssuer,aud:vpc.aud,
    ownerHash:vpc.ownerHash,defaultDeny:true,bypass:false,workersDev:false,preview:false},
  tunnel:{id:vpc.tunnelId,name:'ecv-v5-business',account:pins.accountId,status:'healthy',protocol:'quic',
    publicHostnames:[],networkRoutes:[],inboundServices:['http_status:404']}};
for(const [i,k] of channels.entries()){
  const host=k+'.v5.staging.example-cv.com',port=9541+i;
  const csr=['req','-new','-newkey','ec','-pkeyopt','ec_paramgen_curve:P-256','-nodes'];
  ssl(...csr,'-x509','-days','1','-subj','/CN='+k+'-CA','-addext','basicConstraints=critical,CA:TRUE',
    '-keyout',k+'-root-key','-out',k+'-tls-ca');
  for(const role of ['server','client']){
    const key=k+(role==='server'?'-tls':'-client');
    writeFileSync(join(dir,key+'.ext'),'basicConstraints=CA:FALSE\nextendedKeyUsage='+role+'Auth\nsubjectAltName=DNS:'+host+'\n');
    ssl(...csr,'-subj','/CN='+role,'-keyout',key+'-key','-out',key+'.csr');
    ssl('x509','-req','-in',key+'.csr','-CA',k+'-tls-ca','-CAkey',k+'-root-key','-CAcreateserial',
      '-days','1','-extfile',key+'.ext','-out',key+'-cert');
  }
  writeFileSync(join(dir,k+'-publishable-key'),TEST_KEY);
  const row=(file,id)=>{
    const x=new X509Certificate(read(k+file));
    return {sha256:sha(x.raw),validFrom:x.validFromDate.getTime(),validUntil:x.validToDate.getTime(),...(id?{id}:{})};
  };
  const ca=row('-tls-ca',randomUUID()),server=row('-tls-cert'),client=row('-client-cert',randomUUID());
  observation.certificates[k]={ca,server,client};
  pins.peers[k]={origin:'https://'+host,certificateSha256:client.sha256};
  const service_id=randomUUID();
  vpc.routes[k]={serviceId:service_id,clientId:client.id,caId:ca.id,caSha256:ca.sha256,serverSha256:server.sha256};
  observation.receivers[k]={host,address:'127.0.0.1',port,serverSha256:server.sha256,
    clientSha256:client.sha256,requestCert:true,rejectUnauthorized:true};
  observation.services[k]={service_id,type:'http',name:'ecv-v5-business-'+k,https_port:port,http_port:null,
    host:{ipv4:'127.0.0.1',ipv6:null,hostname:null,resolver_network:null,network:{tunnel_id:vpc.tunnelId}},
    tls_settings:{cert_verification_mode:'verify_full',client_certificate:client.id,certificate_authority:ca.id}};
}
const observed={...structuredClone(pins),worker:observation.worker,projectName:'example-cv-goal-c-staging',
  authOrigin,issuer,jwks:issuer+'/.well-known/jwks.json',databaseHost:'db.'+project+'.supabase.co'};
const approval={pins,observed,vpc,platformAcl:false,cluster:'test-'+project,createdAt:Date.now()-1000,
  expiresAt:Date.now()+600000,caSha256:sha('pg'),jwksSha256:sha('jwks'),publishableKey:TEST_KEY};
observation.host={businessWindow:approval.createdAt+':'+(approval.expiresAt-10_000),
  shortDeadline:approval.expiresAt-10_000,connector:'ecv-v5-business.service',receiver:'ecv-staging.service',receiverActive:true,
  deadline:approval.expiresAt,cutoffArmed:true,probeActive:false,publicSocket:false,publicEdge:false,ingressApproved:false,port443Listening:false};
mock.module('../../lib/v5-approval.ts',{exports:{approval}});
registerHooks({resolve(specifier,ctx,next){
  if(specifier.endsWith('.css?inline'))return {url:'data:text/javascript,export default '+encodeURIComponent(JSON.stringify(readFileSync(new URL(specifier,ctx.parentURL),'utf8'))),shortCircuit:true};
  if(specifier==='vinext/server/app-router-entry')return {url:'data:text/javascript,export default {}',shortCircuit:true};
  if(specifier==='cloudflare:workers')return {url:'data:text/javascript,export class DurableObject {}',shortCircuit:true};
  if(specifier.startsWith('.')&&(ctx.parentURL?.includes('/lib/')||ctx.parentURL?.includes('/worker/'))&&existsSync(new URL(specifier+'.ts',ctx.parentURL)))
    return next(specifier+'.ts',ctx);
  return next(specifier);
}});
const {v5Worker,buildV5Target}=await import('../../lib/v5-target.ts');
const {requireVpcOwner}=await import('../../worker/v5-access.ts');
const {workerVersion}=await import('./worker.mjs');
const {receiverCredentials}=await import('./services.mjs');
const config=workerVersion(observation);

test('three VPC business bindings only, no direct mTLS or probe fallback',()=>{
  assert.deepEqual(config.vpc_services,channels.map(k=>({binding:'USERS_V5_'+k.toUpperCase()+'_VPC',service_id:vpc.routes[k].serviceId})));
  assert.equal(config.mtls_certificates,undefined);
  assert.equal(config.main,'index.js');
  const staging=JSON.parse(readFileSync(new URL('../../wrangler.staging.json',import.meta.url))).env.staging;
  assert.deepEqual(config.migrations,staging.migrations);
  assert.deepEqual(config.durable_objects,staging.durable_objects);
  assert.deepEqual(config.routes,[]);
  for(const change of [o=>o.recovery.namespace='0'.repeat(32),o=>o.recovery.storage='legacy-kv',
    o=>o.recovery.migrationTag=null,o=>o.host.cutoffArmed=false,o=>o.host.shortDeadline++,o=>o.host.probeActive=true,o=>o.access.bypass=true,
    o=>o.tunnel.id=randomUUID(),o=>o.tunnel.networkRoutes.push('x'),o=>o.services.setup.http_port=80,
    o=>o.services.setup.tls_settings.cert_verification_mode='verify_ca',o=>o.services.setup.host.hostname='other',
    o=>o.certificates.text.ca.validUntil=Date.now(),o=>o.receivers.text.port=9542,o=>o.services.text=o.services.setup]){
    const item=structuredClone(observation);change(item);
    assert.throws(()=>workerVersion(item),/V5_VPC/);
  }
  const copy=structuredClone(approval);
  copy.vpc.routes.text.caId=copy.vpc.routes.setup.caId;
  assert.throws(()=>buildV5Target(copy),/V5_VPC_PIN/);
});
test('valid TLS clients work only with their own CA across all six mismatched pairs',async()=>{
  const creds=await receiverCredentials(dir);
  for(const k of channels){
    const accepted=[];
    const server=createServer({...creds.get(k).tls,requestCert:true,rejectUnauthorized:true,minVersion:'TLSv1.2'},socket=>{
      accepted.push(sha(socket.getPeerCertificate().raw));
      socket.end('accepted');
    });
    const errors=[];
    server.on('tlsClientError',(e,peer)=>errors.push({message:e.message,reason:peer.authorizationError}));
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    try{
      for(const client of [k,...channels.filter(x=>x!==k)]){
        const socket=connect({host:'127.0.0.1',port:server.address().port,servername:observation.receivers[k].host,
          ca:creds.get(k).tls.ca,cert:read(client+'-client-cert'),key:read(client+'-client-key'),minVersion:'TLSv1.3'});
        socket.setTimeout(2000,()=>socket.destroy(Error('TLS timeout')));
        let reply='',err;
        socket.on('data',data=>{reply+=data;});
        socket.on('error',e=>{err=e;});
        await new Promise(resolve=>socket.once('close',resolve));
        assert.equal(socket.authorized,true);
        if(err)assert.match(err.code??'',/^ERR_SSL_|^ECONNRESET$/);
        assert.equal(reply,k===client?'accepted':'');
      }
      assert.deepEqual(accepted,[pins.peers[k].certificateSha256]);
      assert.equal(errors.length,2);
      for(const error of errors)assert.equal(error.reason,'UNABLE_TO_VERIFY_LEAF_SIGNATURE',JSON.stringify(error));
    }finally{await new Promise(resolve=>server.close(resolve));}
  }
});

test('business SDK login, setup, original receipt and draft read on isolated VPC bindings',async t=>{
  const {accountAPI}=await import('../../lib/account/api.ts');
  const {createSession}=await import('../../lib/auth/session.ts');
  const {authorizeDraft,introductionService}=await import('../../lib/site/introduction-server.ts');
  const {ownerSetupAPI}=await import('../../lib/site/owner-setup-server.ts');
  const {setupFingerprint}=await import('../../lib/site/owner-setup-contract.ts');
  const auth=await realAuthority({url:authOrigin});
  t.mock.method(globalThis,'fetch',(input,init)=>{
    const req=new Request(input,init);
    assert.equal(new URL(req.url).origin,authOrigin);
    return auth.fetch(req);
  });
  const siteId=randomUUID(),paths=[];
  const env={...config.vars,USERS_RECOVERY_STATE:{idFromName:k=>k,get:()=>({rate:async()=>true})}};
  for(const [i,k] of channels.entries()){
    env[config.vpc_services[i].binding]={async fetch(input,init){
      const req=new Request(input,init),url=new URL(req.url);
      assert.equal(req.redirect,'manual');
      assert.equal(url.origin,pins.peers[k].origin);
      assert.ok(auth.principal(req));
      assert.equal(req.headers.has('cookie'),false);
      paths.push([k,url.pathname]);
      if(k==='qualification')return new Response(null,{status:204});
      if(k==='text')return Response.json({schema_version:1,site:{id:siteId,draft_revision:0},capabilities:{read:true,edit:false,publish:false}});
      const body=await req.json();
      assert.equal(body.action,paths.length===2?'create':'resolve');
      return Response.json({state:'created',requestId:body.args.requestId,siteId});
    }};
  }
  assert.throws(()=>v5Worker({...env,USERS_STAGING_QUALIFICATION_MTLS:{}}),/WORKER_DENIED/);
  assert.throws(()=>v5Worker({...env,USERS_V5_SETUP_VPC:env.USERS_V5_TEXT_VPC}),/WORKER_DENIED/);
  const post=(path,body,headers={})=>new Request(appOrigin+path,{method:'POST',
    headers:{origin:appOrigin,'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
  const login=await accountAPI(post('/api/account/login',{email:'user-a@example.invalid',password:TEST_PASSWORD}),env);
  assert.equal(login.status,200);
  const cookie=login.headers.getSetCookie().map(s=>s.split(';')[0]).join('; ');
  const context=await authorizeDraft(env,createSession(env,cookie,'account',{allowRefresh:false}));
  const args={requestId:randomUUID(),name:'V5',slug:'v-five',contentLanguage:'zh'};
  const headers={cookie,'X-Workspace-Draft-Scope':context.scope};
  for(const [path,input] of [['/api/sites/setup',args],['/api/sites/setup/receipt',
    {requestId:args.requestId,fingerprint:await setupFingerprint(args)}]]){
    const result=await ownerSetupAPI(post(path,input,headers),env);
    assert.equal(result.status,200);
    assert.equal((await result.json()).siteId,siteId);
  }
  assert.equal(await introductionService(env,context).mine(context.handle),siteId);
  assert.deepEqual(paths,[['qualification','/after-password-login'],['setup','/rpc/staging_workspace_setup'],
    ['setup','/rpc/staging_workspace_setup'],['text','/rpc/get_my_site']]);
  const opts={method:'POST',redirect:'manual'};
  const uri=pins.peers.text.origin+'/rpc/get_my_site';
  await assert.rejects(v5Worker(env).setup.fetch(uri,opts),/V5_VPC_REQUEST/);
  await assert.rejects(v5Worker(env).text.fetch(uri,{...opts,redirect:'follow'}),/V5_VPC_REQUEST/);
  for(const status of [302,200]){
    const r=new Response(null,{status});
    if(status===200)Object.defineProperty(r,'redirected',{value:true});
    env.USERS_V5_TEXT_VPC={fetch:async()=>r};
    await assert.rejects(v5Worker(env).text.fetch(uri,opts),/V5_VPC_RESPONSE/);
  }
});

test('Static Assets entry requires a signed Access application assertion for the pinned owner',async t=>{
  const {generateKeyPair,exportJWK,SignJWT}=await import('jose');
  const {privateKey,publicKey}=await generateKeyPair('RS256');
  const jwk={...await exportJWK(publicKey),kid:'ephemeral',alg:'RS256'};
  assert.equal(config.assets.run_worker_first,true);
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    assert.equal(String(url),vpc.accessIssuer+'/cdn-cgi/access/certs');
    assert.equal(opts.redirect,'manual');
    return Response.json({keys:[jwk]});
  });
  const now=Math.floor(Date.now()/1000);
  const sign=(claims,key=privateKey)=>new SignJWT({email,iss:vpc.accessIssuer,type:'app',sub:randomUUID(),
    aud:[vpc.aud],iat:now,exp:now+60,...claims}).setProtectedHeader({alg:'RS256',kid:'ephemeral'}).sign(key);
  const check=token=>requireVpcOwner(vpc,new Request(appOrigin+'/_next/static/app.js',{
    headers:token?{'Cf-Access-Jwt-Assertion':token}:{'Cf-Access-Authenticated-User-Email':email}}));
  await check(await sign({}));
  await assert.rejects(check(null));
  for(const claims of [{iss:'https://other.cloudflareaccess.com'},{aud:['other']},{email:'other@example.invalid'},
    {type:'org'},{exp:now-1},{iat:now+120}])await assert.rejects(check(await sign(claims)));
  const other=await generateKeyPair('RS256');
  await assert.rejects(check(await sign({},other.privateKey)));
  const {default:worker}=await import('../../worker/index.ts');
  let served=0;
  const env={...config.vars,USERS_RECOVERY_STATE:{},ASSETS:{fetch(){served++;return new Response('asset');}}};
  for(const {binding} of config.vpc_services)env[binding]={fetch(){throw Error('unexpected service call');}};
  const entry=token=>worker.fetch(new Request(appOrigin+'/_next/static/app.js',
    {headers:token?{'Cf-Access-Jwt-Assertion':token}:{}}),env,{});
  assert.equal((await entry()).status,503);
  assert.equal((await entry(await sign({email:'other@example.invalid'}))).status,503);
  assert.equal(served,0);
  assert.equal(await (await entry(await sign({}))).text(),'asset');
  assert.equal(served,1);
  // Do not mistake an unsigned/expired assertion rejection for ingress cutoff.
  const good=await sign({});
  const end=Date.now()+95_000;
  env.USERS_V5_BUSINESS_WINDOW=approval.createdAt+':'+end;
  assert.equal((await entry(good)).status,200);
  t.mock.method(Date,'now',()=>end-90_000);
  assert.equal((await entry(good)).status,503);
  assert.equal(served,2);
});

test('short business timer closes VPC ingress before write stop, including previously bound clients',async t=>{
  const {createdAt,expiresAt}=approval;
  const end=expiresAt-10_000,cutoff=end-90_000;
  assert.equal(config.vars.USERS_V5_BUSINESS_WINDOW,createdAt+':'+end);
  const env={...config.vars,USERS_RECOVERY_STATE:{}};
  let sent=0;
  for(const {binding} of config.vpc_services)env[binding]={fetch(){sent++;return new Response(null,{status:204});}};
  for(const wrong of [undefined,'',String(end),createdAt+':'+(expiresAt+1),(createdAt-1)+':'+end,
    (Date.now()+50_000)+':'+end,createdAt+':'+(createdAt+90_000)]){
    const bad=structuredClone(observation);
    bad.host.businessWindow=wrong;
    assert.throws(()=>workerVersion(bad),/V5_VPC_WINDOW/);
    assert.throws(()=>v5Worker({...env,USERS_V5_BUSINESS_WINDOW:wrong}),/V5_VPC_WINDOW/);
  }
  const {ingressCutoff}=await import('../../lib/v5-vpc.ts');
  assert.throws(()=>ingressCutoff({...approval,expiresAt:createdAt+1_000_000},
    createdAt+':'+(createdAt+885_001)),/V5_VPC_WINDOW/);
  const {default:worker}=await import('../../worker/index.ts');
  let now=cutoff-1;
  t.mock.method(Date,'now',()=>now);
  const uri=pins.peers.text.origin+'/rpc/get_my_site';
  const call=()=>({method:'POST',redirect:'manual'});
  const inFlight=at=>v5Worker({...env,USERS_V5_TEXT_VPC:{fetch:async()=>{
    now=at;
    return new Response(null,{status:204});
  }}}).text.fetch(uri,call());
  assert.equal((await inFlight(cutoff)).status,204);
  now=cutoff-1;
  await assert.rejects(inFlight(end),/V5_VPC_RESPONSE/);
  now=cutoff-1;
  const live=v5Worker(env);
  now=cutoff;
  assert.throws(()=>v5Worker(env),/V5_VPC_WINDOW/);
  await assert.rejects(live.text.fetch(uri,call()),/V5_VPC_REQUEST/);
  assert.equal(sent,0);
  assert.equal((await worker.fetch(new Request(appOrigin+'/'),env,{})).status,503);
});

test('VPC checks the final body chunk and EOF against the hard stop without extending ingress',async t=>{
  const end=approval.expiresAt-10_000,cutoff=end-90_000;
  let now;
  t.mock.method(Date,'now',()=>now);
  const {businessService}=await import('../../lib/v5-vpc.ts');
  const origin=pins.peers.setup.origin,routine='staging_workspace_setup';
  const target={channels:[{service:'setup',origin}],setup:{routine},expiresAt:approval.expiresAt};
  for(const mode of ['on-time','late-chunk','late-eof','cancel']){
    let source,cancelled=false;
    const binding={fetch(){
      now=end-2;
      return new Response(new ReadableStream({
        start(controller){source=controller;},
        cancel(){cancelled=true;},
      }),{headers:{'Content-Type':'application/json'}});
    }};
    now=cutoff-1;
    const res=await businessService(target,'setup',binding,cutoff)
      .fetch(origin+'/rpc/'+routine,{method:'POST',redirect:'manual'});
    assert.equal(res.headers.get('content-type'),'application/json');
    if(mode==='cancel'){
      await res.body.cancel();
      assert.equal(cancelled,true);
      continue;
    }
    const reader=res.body.getReader();
    const first=reader.read();
    source.enqueue(new TextEncoder().encode('{}'));
    assert.equal((await first).done,false);
    const last=reader.read();
    now=mode==='on-time'?end-1:end;
    if(mode==='late-chunk')source.enqueue(new TextEncoder().encode(' '));
    else source.close();
    if(mode==='on-time')assert.equal((await last).done,true);
    else await assert.rejects(last,/V5_VPC_RESPONSE/);
    if(mode==='late-chunk')assert.equal(cancelled,true);
  }
});
