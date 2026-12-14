import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire,registerHooks} from 'node:module';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {directHost,bindHostedIdentity} from '../lib/hosted-identity.ts';
import {mainClusterIdentity} from '../ops/v5/identity-fixture.mjs';
import {bindRuntime,directConfig,identityQuery,readDirectIdentity} from '../ops/v5/identity.mjs';

const project='z'.repeat(20),host='db.'+project+'.supabase.co';
const scope={project,organizationId:'hwrahfowwsmukqccyybf',databaseHost:host,cluster:'main',
  projectName:'example-cv-goal-c-staging',caSha256:'e'.repeat(64),serverVersionNum:170012,
  createdAt:Date.now()-1000,expiresAt:Date.now()+600000};

test('operator query never accepts production, retired projects or a host as a Ref',()=>{
  for(const bad of ['makwjnbubmrmopjhzror','vellypyadcxkvqftsbrg','kkrunaccewquetvuhzxe',
    'dohzefpmhnzbmmmoyncx',host,"'"])assert.throws(()=>identityQuery(bad),/HOSTED_PROJECT/);
  assert.equal(directHost(project),host);
  assert.match(identityQuery(project),/pg_catalog\.pg_control_system\(\)/);
});

test('management, Direct, approval and dashboard CA must independently agree',()=>{
  const input=mainClusterIdentity(scope);
  assert.equal(bindHostedIdentity(scope,input).systemDigest,input.approved.systemDigest);
  const bad={
    approved:{organizationId:'other',project:'y'.repeat(20),createdAt:scope.createdAt+1,
      projectCreatedAt:scope.createdAt-86400000,expiresAt:scope.expiresAt+1,systemDigest:'b'.repeat(64)},
    management:{organizationId:'other',name:'other',region:'other',status:'PAUSED',host:'other',
      version:'17.12.0.003',projectCreatedAt:scope.createdAt},
    direct:{host:host+'.invalid',sslmode:'require',caSha256:'f'.repeat(64),port:6543},
    ca:{source:'wire',project:'y'.repeat(20),sha256:'f'.repeat(64)}
  };
  for(const channel of ['management','direct'])Object.assign(bad[channel],{
    project:'y'.repeat(20),pg:170011,cluster:'other',tls:false,reader:'anon',database:'other',
    observedAt:scope.createdAt+1000,systemDigest:'f'.repeat(64),bootMicros:'1000000000000000'
  });
  for(const [channel,values] of Object.entries(bad)){
    const missing=structuredClone(input);delete missing[channel];
    assert.throws(()=>bindHostedIdentity(scope,missing));
    for(const [key,value] of Object.entries(values)){
      const changed=structuredClone(input);changed[channel][key]=value;
      assert.throws(()=>bindHostedIdentity(scope,changed),/HOSTED_/,channel+'.'+key);
    }
  }
});

test('not-yet-active, expired, over-budget or different target decisions stop',()=>{
  for(const bad of [{expiresAt:Date.now()-1},{createdAt:Date.now()+60000},
    {expiresAt:scope.createdAt+86400000},{cluster:'other'},{databaseHost:'pooler.supabase.com'}]){
    const s={...scope,...bad};
    assert.throws(()=>bindHostedIdentity(s,mainClusterIdentity(s)),/HOSTED_/);
  }
});

function fixtureCA(){
  const ca=execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:P-256',
    '-nodes','-days','1','-subj','/CN=offline-test','-addext','basicConstraints=critical,CA:TRUE',
    '-keyout','/dev/null'],{encoding:'utf8',stdio:['ignore','pipe','pipe']});
  return ca;
}

test('pg uses only the pinned CA bytes, host and verify-full TLS checks',()=>{
  const ca=fixtureCA();
  const digest=s=>createHash('sha256').update(s).digest('hex');
  const config=directConfig(project,ca,digest(ca));
  assert.equal(config.host,host);assert.equal(config.ssl.servername,host);
  assert.equal(config.ssl.rejectUnauthorized,true);assert.equal(config.ssl.ca,ca);
  assert.ok(config.ssl.checkServerIdentity(host,{subjectaltname:'DNS:wrong.invalid'}) instanceof Error);
  assert.ok(config.ssl.checkServerIdentity('wrong.invalid',{subjectaltname:'DNS:'+host}) instanceof Error);
  assert.throws(()=>directConfig(project,ca,digest('other')),/HOSTED_CA/);
  assert.throws(()=>directConfig(project,ca+ca,digest(ca+ca)),/HOSTED_CA/);
});

test('read permit and independent dashboard pin are required before connecting',async()=>{
  const {management,ca}=mainClusterIdentity(scope);
  const input={permit:scope,management,certificate:ca};
  await assert.rejects(readDirectIdentity({...input,permit:{...scope,expiresAt:Date.now()-1}}),/HOSTED_APPROVAL/);
  await assert.rejects(readDirectIdentity({...input,management:{...management,host:'pooler.invalid'}}),/HOSTED_MANAGEMENT/);
  await assert.rejects(readDirectIdentity({...input,certificate:{...ca,source:'wire'}}),/HOSTED_CA/);
  await assert.rejects(readDirectIdentity(input),/HOSTED_CREDENTIAL/);
});

test('read permit expiring during simulated TLS connect prevents query dispatch',async t=>{
  const ca=fixtureCA();
  const permit={...scope,caSha256:createHash('sha256').update(ca).digest('hex')};
  const {management,ca:certificate}=mainClusterIdentity(permit);
  // Users CI deliberately has no operator dependencies. Keep the simulated
  // transport local to the operator's require() and to this test only.
  const parent=new URL('../scripts/s36-hosted/package.json',import.meta.url);
  const driver=new URL('../ops/v5/identity-fixture.mjs',import.meta.url).href;
  const hook=registerHooks({
    resolve(name,context,next){
      if(name==='pg'&&context.parentURL===parent.href)return {shortCircuit:true,url:driver};
      return next(name,context);
    }
  });
  t.after(()=>hook.deregister());
  const {Client}=createRequire(parent)('pg');
  const clock=t.mock.method(Date,'now',()=>permit.createdAt+10);
  t.mock.method(Client.prototype,'connect',async function(){
    assert.equal(this.config.host,host);
    assert.equal(this.config.ssl.rejectUnauthorized,true);
    assert.equal(this.config.ssl.ca,ca);
    this.connection.stream={encrypted:true,authorized:true,servername:host,
      getPeerCertificate:()=>({subjectaltname:'DNS:'+host})};
    clock.mock.mockImplementation(()=>permit.expiresAt);
  });
  const query=t.mock.method(Client.prototype,'query',()=>assert.fail('read after cutoff'));
  const close=t.mock.method(Client.prototype,'end',async()=>undefined);
  await assert.rejects(readDirectIdentity({permit,management,certificate,ca,password:'offline-only'}),/HOSTED_APPROVAL/);
  assert.equal(query.mock.callCount(),0);
  assert.equal(close.mock.callCount(),1);
});

test('setup requires the pinned same-backend TLS observer with a scoped Owner session',()=>{
  const t={...scope,issuer:'https://'+project+'.supabase.co/auth/v1',
    database:{serverVersionNum:scope.serverVersionNum},native:{bootMicros:'1797229545000000'}};
  const admission=bindRuntime(`AS $session$
BEGIN
 IF claims->>'iss' IS DISTINCT FROM '${t.issuer}' THEN RAISE insufficient_privilege; END IF;
 SELECT 1 WHERE w.project_ref = '${project}';
END $session$;
AS $intent$
BEGIN
END $intent$;
AS $scope$ SELECT a.uid,a.sid FROM goal_c_r3_private.session_actor(true) a; $scope$;`,'phase1-admission.sql',t);
  const source='CREATE ROLE ecv_staging_setup_writer NOLOGIN NOINHERIT;\nAS $b2$\nBEGIN\nEND $b2$;';
  const render=a=>bindRuntime(source,'v5-install.sql',t,a);
  const setup=render(admission);
  assert.equal(admission.split('pg_catalog.pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl IS TRUE').length,3);
  assert.match(setup,/p.proconfig=ARRAY\['search_path=""'\][^]*V5_TRUSTED_SESSION_MISMATCH[^]*CREATE ROLE/);
  assert.match(setup,/goal_c_r3_probe_api[^]*goal_c_r3_probe_request[^]*business_qualified\(\) IS DISTINCT FROM TRUE/);
  assert.doesNotMatch(setup,/pg_stat_ssl|GRANT/i);
  assert.equal(bindRuntime(source,'v5-install.sql',{...t,native:undefined}),source);
  assert.throws(()=>render(undefined),/V5_TRUSTED_SESSION_REQUIRED/);
  for(const token of [t.native.bootMicros,t.issuer,"w.project_ref = '"+project+"'",String(t.expiresAt),
    'session_actor(true)','ssl IS TRUE','pg_backend_pid()']){
    assert.throws(()=>render(admission.replace(token,'changed')),/V5_TRUSTED_SESSION_REQUIRED/,token);
  }
});
