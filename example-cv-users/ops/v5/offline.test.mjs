// Explicit offline test process only. No Worker deploy, service listeners or SQL connection.
// Run with node --experimental-test-module-mocks --test ops/v5/offline.test.mjs
import {mainClusterIdentity} from './identity-fixture.mjs';
import test,{mock} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {existsSync} from 'node:fs';
import {mkdtemp,rm,writeFile,copyFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {realAuthority,TEST_KEY,TEST_PASSWORD} from '../../tests/auth-fixture.mjs';

const project='z'.repeat(20);
const authOrigin='https://'+project+'.supabase.co', issuer=authOrigin+'/auth/v1';
const appOrigin='https://app.staging.example.test';
const peers=Object.fromEntries(['qualification','setup','text'].map((service,i)=>[service,{
  origin:'https://'+service+'.staging.example.test',certificateSha256:String(i+1).repeat(64)}]));
const pins={organizationId:'hwrahfowwsmukqccyybf',accountId:'c'.repeat(32),recoveryNamespace:'d'.repeat(32),
  serverVersionNum:Number(process.env.V5_PARSER_PG??170011),project,appOrigin,peers};
const observed={...structuredClone(pins),worker:'example-cv-users-staging',projectName:'example-cv-goal-c-staging',
  authOrigin,issuer,jwks:issuer+'/.well-known/jwks.json',databaseHost:'db.'+project+'.supabase.co'};
const approval={pins,observed,platformAcl:process.env.V5_PARSER_ACL==='1',cluster:'test-'+project,createdAt:Date.now()-1000,expiresAt:Date.now()+600000,
  caSha256:'e'.repeat(64),jwksSha256:'f'.repeat(64),publishableKey:TEST_KEY};
function withNative(){
  const {caSha256,createdAt,expiresAt}=approval;
  return {...approval,cluster:'main',identity:mainClusterIdentity({
    organizationId:pins.organizationId,project,projectName:observed.projectName,databaseHost:observed.databaseHost,
    serverVersionNum:pins.serverVersionNum,cluster:'main',caSha256,createdAt,expiresAt})};
}
if(process.env.V5_PARSER_NATIVE==='1')Object.assign(approval,withNative());
mock.method(globalThis,'fetch',()=>{throw Error('NO_EXTERNAL_IO');});
mock.module('../../lib/v5-approval.ts',{exports:{approval}});
registerHooks({resolve(specifier,context,next){
  if(specifier.startsWith('.')&&context.parentURL?.includes('/lib/')&&
     existsSync(new URL(specifier+'.ts',context.parentURL)))return next(specifier+'.ts',context);
  return next(specifier);
}});
const {v5Target,buildV5Target,v5Scope}=await import('../../lib/v5-target.ts');
const {configuration}=await import('../../lib/config.ts');
const {workerVersion}=await import('./worker.mjs');
const {v5Receivers,receiverCredentials}=await import('./services.mjs');
const {accountAPI}=await import('../../lib/account/api.ts');
const {createSession}=await import('../../lib/auth/session.ts');
const {authorizeDraft,introductionService}=await import('../../lib/site/introduction-server.ts');
const {ownerSetupAPI}=await import('../../lib/site/owner-setup-server.ts');
const {setupFingerprint}=await import('../../lib/site/owner-setup-contract.ts');
const observation={account:pins.accountId,worker:observed.worker,recoveryNamespace:pins.recoveryNamespace,
  serviceDns:Object.fromEntries(Object.entries(peers).map(([k,p])=>[k,[{name:new URL(p.origin).hostname,type:'AAAA',proxied:false}]])),
  certificates:Object.fromEntries(Object.entries(peers).map(([k,p])=>[k,{id:randomUUID(),origin:p.origin,
    sha256:p.certificateSha256,expiresAt:approval.expiresAt+1000}]))};

test('main never authorizes a target alone and incomplete evidence cannot downgrade',()=>{
  const input=withNative();
  assert.throws(()=>buildV5Target({...input,identity:undefined}),/V5_BINDING_DENIED/);
  assert.equal(buildV5Target(input).native.systemDigest,input.identity.approved.systemDigest);
  assert.throws(()=>buildV5Target({...input,cluster:'test-'+project}),/HOSTED_APPROVAL/);
  assert.equal(buildV5Target({...input,cluster:'test-'+project,identity:undefined}).native,undefined);
});

test('all three direct service names and certificate lifetimes must cover the window',()=>{
  for(const service of Object.keys(peers)){
    const bad=structuredClone(observation);
    const records=bad.serviceDns[service];
    records.push({...records[0],type:'A',proxied:true});
    assert.throws(()=>workerVersion(bad),/V5_DIRECT_DNS_REQUIRED/);
    bad.serviceDns[service]=[];
    assert.throws(()=>workerVersion(bad),/V5_DIRECT_DNS_REQUIRED/);
    bad.serviceDns[service]=observation.serviceDns[service];
    bad.certificates[service].expiresAt=approval.expiresAt;
    assert.throws(()=>workerVersion(bad),/V5_MTLS_READBACK/);
  }
});

test('validate TLS contexts and project credentials as a set before listening',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'ecv-v5-'));
  t.after(()=>rm(dir,{recursive:true}));
  for(const [name,peer] of Object.entries(peers)){
    const prefix=join(dir,name+'-');
    execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:P-256',
      '-nodes','-days','1','-subj','/CN=fixture','-addext','subjectAltName=DNS:'+new URL(peer.origin).hostname,
      '-keyout',prefix+'tls-key','-out',prefix+'tls-cert'],{stdio:'pipe',timeout:5000});
    await copyFile(prefix+'tls-cert',prefix+'tls-ca');
    await writeFile(prefix+'publishable-key',TEST_KEY);
  }
  assert.equal((await receiverCredentials(dir)).size,3);
  const last=join(dir,'text-publishable-key');
  await writeFile(last,TEST_KEY+'other');
  await assert.rejects(receiverCredentials(dir),/V5_RECEIVER_PROJECT/);
  await writeFile(last,TEST_KEY);
  await copyFile(join(dir,'setup-tls-key'),join(dir,'text-tls-key'));
  await assert.rejects(receiverCredentials(dir),/key values mismatch/i);
});

test('separate PostgREST subtree, exact server bindings, no cross-channel policy',()=>{
  const t=v5Target(),services=v5Receivers();
  assert.equal(t.database.socketPath,'/run/ecv-staging-api/rpc/postgrest.sock');
  for(const channel of t.channels){
    const b=services.binding(channel);
    for(const other of t.channels)assert.equal(v5Scope(b,other.service),channel===other);
    assert.equal(v5Scope({...b,testOnly:true},channel.service),false);
  }
  assert.equal(t.setup.routine,'staging_workspace_setup');
  assert.equal(t.text.length,8);
  assert.throws(()=>buildV5Target({...approval,expiresAt:approval.createdAt+86400001}));
  assert.throws(()=>buildV5Target({...approval,cluster:'wrong'}));
  assert.throws(()=>buildV5Target({...approval,observed:{...observed,project:'x'.repeat(20)}}));
  const config=workerVersion(observation);
  assert.deepEqual(config.routes,[]);
  assert.equal(config.workers_dev,false);
  assert.equal(config.mtls_certificates.length,3);
  const bad=structuredClone(observation);
  bad.certificates.text.id=bad.certificates.setup.id;
  assert.throws(()=>workerVersion(bad));
});

test('SDK login, dedicated setup and receipt paths, private text read use separate Worker bindings',async t=>{
  const auth=await realAuthority({url:authOrigin});
  t.mock.method(globalThis,'fetch',(input,init)=>{
    const req=new Request(input,init);
    assert.equal(new URL(req.url).origin,authOrigin);
    return auth.fetch(req);
  });
  const paths=[],siteId=randomUUID();
  let accept=true;
  const transport=service=>({async fetch(input,init){
    const req=new Request(input,init);
    const url=new URL(req.url);
    paths.push([url.origin,url.pathname]);
    assert.equal(url.origin,peers[service].origin);
    assert.ok(auth.principal(req));
    if(service==='qualification')return new Response(null,{status:accept?204:403});
    if(service==='text')return Response.json({schema_version:1,site:{id:siteId,draft_revision:0},capabilities:{read:true,edit:false,publish:false}});
    const body=await req.json();
    assert.equal(body.action,paths.length===2?'create':'resolve');
    return Response.json({state:'created',requestId:body.args.requestId,siteId});
  }});
  const env={...workerVersion(observation).vars,USERS_RECOVERY_STATE:{idFromName:k=>k,get:()=>({rate:async()=>true})},
    USERS_STAGING_QUALIFICATION_MTLS:transport('qualification'),USERS_STAGING_SETUP_MTLS:transport('setup'),
    USERS_STAGING_TEXT_MTLS:transport('text')};
  assert.equal(configuration(env).project,project);
  assert.throws(()=>configuration({...env,USERS_OWNER_QUALIFICATION_ACTIVITY_MODE:'owner-r3-v1'}));
  assert.throws(()=>configuration({...env,USERS_STAGING_TEXT_MTLS:env.USERS_STAGING_SETUP_MTLS}));
  const post=(path,body,headers={})=>new Request(appOrigin+path,{method:'POST',
    headers:{origin:appOrigin,'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
  const login=()=>accountAPI(post('/api/account/login',{email:'user-a@example.invalid',password:TEST_PASSWORD}),env);
  const res=await login();
  assert.equal(res.status,200);
  const cookie=res.headers.getSetCookie().map(s=>s.split(';')[0]).join('; ');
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
  assert.deepEqual(paths,[[peers.qualification.origin,'/after-password-login'],
    [peers.setup.origin,'/rpc/staging_workspace_setup'],[peers.setup.origin,'/rpc/staging_workspace_setup'],
    [peers.text.origin,'/rpc/get_my_site']]);
  accept=false;
  const denied=await login();
  assert.equal(denied.status,403);
  assert.deepEqual(denied.headers.getSetCookie(),[]);
  assert.equal((await accountAPI(post('/api/account/register',{}),env)).status,404);
});

// The SQL-only test runs in a separate process for each PG profile. Parsing
// consumes the SQL in memory and never passes bytes to a database client.
if(process.env.V5_PARSER_STAGES){
  const {spawnSync}=await import('node:child_process');
  const {renderV5}=await import('./render.mjs');
  test('sealed 20 steps + setup, separate open, retire and readbacks parse on PG17',()=>{
    const {files,manifest}=renderV5(process.env.V5_PARSER_STAGES);
    assert.equal(manifest.installOrder.length,21);
    assert.equal(manifest.installOrder.at(-1),'v5-install.sql');
    assert.equal(files.size,32);
    for(const name of manifest.shutdownOrder)assert.ok(files.has(name));
    assert.ok(!files.has('overlay-04.sql'));
    for(const file of ['v5-install.sql','v5-enable.sql']){
      const sql=files.get(file);
      assert.ok(sql.includes('AS owner_hash')&&sql.indexOf('LIMIT 0;')>sql.indexOf('AS owner_hash'));
      assert.doesNotMatch(sql,/@observer_probe@|:'[a-z_]+/);
      assert.match(sql,/clock_timestamp\(\)>=to_timestamp/);
    }
    const terminate=files.get('phase1-stop.sql').split('DO $terminate$')[1];
    assert.match(terminate,/V5_WRONG_TARGET[^]*V5_SHUTDOWN_BUSY[^]*V5_NOT_CLOSED[^]*pg_terminate_backend/);
    assert.doesNotMatch(terminate,/pg_postmaster_start_time|to_timestamp/);
    for(const [name,sql] of files){
      assert.ok(sql.includes('V5_WRONG_TARGET'),name);
      assert.equal(sql.includes('pg_catalog.pg_control_system()'),!!approval.identity,name);
      if(approval.identity){
        const live=manifest.installOrder.includes(name)||['phase1-watermark-activation.sql','phase1-open.sql','v5-enable.sql'].includes(name);
        const extra=name==='phase1-admission.sql'?2:name==='v5-install.sql'?1:0;
        assert.equal(sql.split('pg_catalog.pg_postmaster_start_time()').length-1,Number(live)+extra,name);
        assert.equal(sql.split('pg_catalog.pg_control_system()').length,name==='phase1-stop.sql'?3:2,name);
        assert.ok(sql.includes(approval.identity.approved.systemDigest),name);
        assert.doesNotMatch(sql,/GRANT[^;]+pg_control_system/i);
      }
      assert.equal(sql.includes('UNEXPECTED_HOSTED_RLS_TRIGGER_ACL'),name==='overlay-01.sql'&&approval.platformAcl);
      assert.doesNotMatch(sql,/ecv-b2-local|ecv_b2_observer|b2_abort|b2_pause|pg_sleep\(|@cluster@|@version@|@deadline@/);
    }
    const parse=spawnSync('python3',['-B','-c',`
import sys,json,re,pglast
assert pglast.get_postgresql_version()[0]==17
data=json.load(sys.stdin)
for name,sql in data.items():
    sql=re.sub(r":'(actor_id|site_id|operation_id|session_id)'","'00000000-0000-4000-8000-000000000001'",sql)
    try:
        assert pglast.parse_sql(sql)
        if name.startswith("v5-") or name in ("phase1-stop.sql","phase1-admission.sql"): pglast.parse_plpgsql(sql)
    except Exception as e:
        raise RuntimeError(name) from e
print("PG17 parsed",len(data),"SQL units, including 7 V5 templates checked by parse_plpgsql")
`],{input:JSON.stringify(Object.fromEntries(files)),encoding:'utf8'});
    assert.equal(parse.status,0,parse.stderr);
    console.log(parse.stdout.trim(),manifest.serverVersionNum,manifest.platformAclIncluded);
  });
}
