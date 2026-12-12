import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {clientFingerprint} from '../ops/sgp1/receiver-credentials.mjs';
import {ownerQualificationPaths} from '../lib/business/owner-qualification-contract.mjs';
import {TARGET} from '../lib/config.ts';
import {composeClosedStaging,hostedSetupPolicy} from '../lib/hosted-staging-offline.ts';
import {composeClosedRuntime} from '../lib/hosted-staging-runtime.ts';
import {textDraftArgs} from '../lib/business/introduction-repository.mjs';
import {ownerSetupPath,setupFingerprint} from '../lib/site/owner-setup-contract.ts';

function inputs(project='z'.repeat(20)){
  const pins={
    organizationId:'y'.repeat(20),accountId:'a'.repeat(32),recoveryNamespace:'b'.repeat(32),
    project,serverVersionNum:170012,appOrigin:'https://app.staging.example.test',
    peers:Object.fromEntries(['qualification','setup','text'].map((service,i)=>[service,{
      origin:'https://'+service+'.staging.example.test',certificateSha256:String(i+1).repeat(64),
    }])),
  };
  const authOrigin='https://'+project+'.supabase.co';
  const issuer=authOrigin+'/auth/v1';
  return {pins,observed:{...structuredClone(pins),worker:'example-cv-users-staging',
    projectName:'example-cv-goal-c-staging',authOrigin,issuer,jwks:issuer+'/.well-known/jwks.json',
    databaseHost:'db.'+project+'.supabase.co'}};
}

test('offline Hosted wiring remains inert even with matching independent observations',()=>{
  const {pins,observed}=inputs();
  const draft=composeClosedStaging(pins,observed);
  assert.equal(draft.enabled,false);
  assert.equal(draft.qualification.activityEnabled,false);
  assert.equal(draft.database.profile,'goal_c_r3_api');
  assert.equal(draft.database.sslmode,'verify-full');
  assert.equal(draft.database.socketPath,'/run/ecv-staging/postgrest.sock');
  assert.deepEqual(draft.channels.map(c=>c.service),['qualification','setup','text']);
  assert.equal(new Set(draft.channels.map(c=>c.binding)).size,3);
  assert.throws(()=>{draft.enabled=true;},TypeError);
  observed.peers.setup.origin='https://elsewhere.staging.example.test';
  assert.equal(draft.channels[1].origin,pins.peers.setup.origin);
  assert.equal(draft.setup.routine,'staging_workspace_setup');
  assert.deepEqual(draft.text.map(p=>p.routine).sort(),[
    'get_my_site','read_introduction','read_introduction_receipt','read_resume_text',
    'read_resume_text_operation','read_text_publication_operation','save_resume_text','save_text_draft',
  ]);
});

test('closed qualification only describes password login, never session refresh or activity',()=>{
  const {pins,observed}=inputs();
  const {qualification}=composeClosedStaging(pins,observed);
  assert.deepEqual(qualification,{
    login:ownerQualificationPaths.login,loginOnly:true,activityEnabled:false,preparePrivateWorkspace:true,
  });
});

test('each receiver fingerprint preserves all 32 bytes of its independently matched pin',()=>{
  const {pins,observed}=inputs();
  const mixed='ab00c1ef'.repeat(8);
  pins.peers.setup.certificateSha256=observed.peers.setup.certificateSha256=mixed;
  const {channels}=composeClosedStaging(pins,observed);
  for(const channel of channels){
    assert.equal(clientFingerprint(channel.trustedFingerprint),true,channel.service);
    assert.equal(channel.trustedFingerprint.replaceAll(':','').toLowerCase(),pins.peers[channel.service].certificateSha256);
  }
  assert.equal(channels[1].trustedFingerprint,Array(8).fill('AB:00:C1:EF').join(':'));
});

test('the production project is refused even when all dependent URLs agree',()=>{
  const {pins,observed}=inputs(TARGET);
  assert.throws(()=>composeClosedStaging(pins,observed),/HOSTED_STAGING_MISMATCH/);
});

test('Hosted readback must match independently supplied pins across every service',()=>{
  const {pins,observed}=inputs();
  assert.throws(()=>composeClosedStaging(null,observed));
  for(const key of Object.keys(observed)){
    if(key==='peers')continue;
    assert.throws(()=>composeClosedStaging(pins,{...observed,[key]:'changed'}),key);
  }
  for(const service of Object.keys(pins.peers)){
    for(const field of ['origin','certificateSha256']){
      const changed=structuredClone(observed);
      changed.peers[service][field]='mismatch';
      assert.throws(()=>composeClosedStaging(pins,changed));
    }
  }
  for(const change of [
    p=>{p.appOrigin='https://admin.example-cv.com';},
    p=>{p.serverVersionNum=170010;},p=>{p.peers.text.origin=p.appOrigin;},
    p=>{p.peers.setup.certificateSha256=p.peers.qualification.certificateSha256;},
    p=>{p.peers.setup.origin='https://setup.staging.example.invalid';},
    p=>{p.peers.setup.origin='http://setup.staging.example.test';},
    p=>{p.enabled=true;},p=>{p.peers.publish=p.peers.setup;},
  ]){
    const pair=inputs();
    change(pair.pins);
    change(pair.observed);
    assert.throws(()=>composeClosedStaging(pair.pins,pair.observed));
  }
});

test('dedicated setup uses existing status, creation and original receipt codecs',async()=>{
  const policy=hostedSetupPolicy;
  const siteId=crypto.randomUUID(),requestId=crypto.randomUUID();
  const setup={name:'工作区',slug:'my-workspace',contentLanguage:'zh',requestId};
  const status=policy.readCall({action:'status',args:{}});
  const prior={state:'private',siteId,creationEnabled:false};
  assert.deepEqual(policy.readReply(prior,status),prior);
  const create=policy.readCall({action:'create',args:setup});
  const receipt=policy.readCall({action:'resolve',args:{requestId,fingerprint:await setupFingerprint(setup)}});
  const expected={state:'created',siteId,requestId};
  for(const call of [create,receipt]){
    assert.deepEqual(policy.readReply(expected,call),expected);
    assert.throws(()=>policy.readReply({...expected,requestId:crypto.randomUUID()},call));
  }
  assert.throws(()=>policy.readCall({action:'publish',args:{}}));
});

test('SQL review source is blocked before DDL and is separate from Phase 1',()=>{
  const sql=readFileSync(new URL('../supabase/candidates/staging-offline/workspace-activation.sql.in',import.meta.url),'utf8');
  const statements=sql.replace(/^--.*$/gm,'').trim();
  assert.match(statements,/^BEGIN;\s*DO \$offline\$ BEGIN RAISE EXCEPTION 'OFFLINE_REVIEW_ONLY'; END \$offline\$;/);
  assert.match(statements,/ROLLBACK;$/);
  assert.doesNotMatch(statements,/\b(?:COMMIT|GRANT|REVOKE|DROP|TRUNCATE|DELETE|CREATE OR REPLACE)\b/i);
  assert.ok(sql.includes('CREATE FUNCTION goal_c_r3_api.'+hostedSetupPolicy.routine+'('));
  assert.match(sql,/enabled boolean NOT NULL DEFAULT false/);
  assert.match(sql,/\.sites\.example\.test/);
  assert.doesNotMatch(sql,/\.sites\.example-cv\.com/);
});

test('closed Worker and receivers share one project, three distinct channels and no dispatch',()=>{
  const {pins,observed}=inputs();
  const runtime=composeClosedRuntime(pins,observed);
  assert.equal(runtime.enabled,false);
  assert.equal(runtime.worker.issuer,observed.issuer);
  assert.equal(runtime.worker.jwks,observed.jwks);
  assert.equal(runtime.database.loginRole,'goal_c_r3_probe_api');
  assert.equal(runtime.database.requestRole,'goal_c_r3_probe_request');
  assert.equal(runtime.qualification.url,pins.peers.qualification.origin+ownerQualificationPaths.login);
  assert.equal(runtime.qualification.phaseOneActivity,false);
  assert.equal(runtime.qualification.enabled,false);
  for(const r of runtime.receivers){
    assert.equal(r.enabled,false);
    assert.equal(r.origin,pins.peers[r.service].origin);
    assert.equal(r.authIssuer,runtime.worker.issuer);
    assert.equal(r.registrarHost,observed.databaseHost);
    assert.equal(r.project,pins.project);
    assert.equal(r.socketPath,runtime.database.socketPath);
    assert.equal(r.profile,runtime.database.profile);
    assert.ok(Object.isFrozen(r));
  }
  assert.throws(()=>composeClosedRuntime(pins,{...observed,issuer:'https://other.staging.example.test'}));
  assert.throws(()=>composeClosedRuntime(pins,{...observed,enabled:true}));
});

test('offline Stage 40 routes retain the original request for same-key receipt decoding',async()=>{
  const {pins,observed}=inputs();
  const runtime=composeClosedRuntime(pins,observed);
  const siteId=crypto.randomUUID(),requestId=crypto.randomUUID();
  const status=runtime.status();
  const prior={state:'private',siteId,creationEnabled:false};
  assert.deepEqual(status.readReply(200,JSON.stringify(prior)),prior);
  const input={name:'测试工作区',slug:'owner-test',requestId,contentLanguage:'en'};
  const create=runtime.setup(ownerSetupPath,input);
  const receipt=runtime.setup(ownerSetupPath+'/receipt',{requestId,fingerprint:await setupFingerprint(input)});
  input.requestId=crypto.randomUUID();
  const expected={state:'created',requestId,siteId};
  for(const [call,action] of [[create,'create'],[receipt,'resolve']]){
    assert.equal(call.enabled,false);
    assert.equal(call.binding,'USERS_STAGING_SETUP_MTLS');
    assert.equal(call.url,pins.peers.setup.origin+'/rpc/staging_workspace_setup');
    assert.equal(call.postgrest.path,'/rpc/staging_workspace_setup');
    assert.deepEqual(call.postgrest.headers,{'Accept-Profile':'goal_c_r3_api','Content-Profile':'goal_c_r3_api'});
    assert.equal(JSON.parse(call.body).action,action);
    assert.equal(JSON.parse(call.body).args.requestId,requestId);
    assert.deepEqual(call.readReply(200,JSON.stringify(expected)),expected);
    assert.throws(()=>call.readReply(200,JSON.stringify({...expected,requestId:input.requestId})),/RESULT_UNKNOWN/);
    assert.throws(()=>call.readReply(503,JSON.stringify(expected)),/RESULT_UNKNOWN/);
    assert.throws(()=>call.readReply(400,'{"code":"22023"}'),/INVALID_INPUT/);
    assert.throws(()=>call.readReply(503,'{"code":"PT503"}'),/NOT_CONFIGURED/);
    assert.throws(()=>call.readReply(409,'{"code":"42501"}'),/RESULT_UNKNOWN/);
    assert.throws(()=>call.readReply(403,'{"code":"42501"}'),/BUSINESS_DENIED/);
    assert.throws(()=>call.readReply(409,'{"code":"PT409"}'),/REQUEST_CONFLICT/);
    assert.throws(()=>call.readReply(200,' '.repeat(1025)+JSON.stringify(expected)),/RESULT_UNKNOWN/);
  }
  assert.throws(()=>runtime.setup(ownerSetupPath+'?action=create',input),/INVALID_INPUT/);
});

test('offline text channel preserves bilingual canonical bytes and site-bound readback',()=>{
  const {pins,observed}=inputs();
  const runtime=composeClosedRuntime(pins,observed);
  const siteId=crypto.randomUUID();
  const entries=[{id:crypto.randomUUID(),position:0,translations:{zh:'简介',en:'About me'}}];
  const args=textDraftArgs(siteId,{schema_version:1,request_id:crypto.randomUUID(),
    expected_draft_revision:0,payload:{schema_version:1,entries}});
  const save=runtime.text('save_text_draft',args);
  assert.equal(save.binding,'USERS_STAGING_TEXT_MTLS');
  assert.equal(save.body,JSON.stringify(args));
  assert.equal(save.url,pins.peers.text.origin+'/rpc/save_text_draft');
  const retry=runtime.text('read_text_publication_operation',{...args,operation:'save_text_draft'});
  assert.equal(JSON.parse(retry.body).canonical_request,args.canonical_request);
  const read=runtime.text('read_introduction',{target:siteId});
  const row={site_id:siteId,schema_version:1,section_revision:1,draft_revision:1,entries};
  assert.deepEqual(read.readReply(200,JSON.stringify(row)),row);
  assert.throws(()=>read.readReply(200,JSON.stringify({...row,site_id:crypto.randomUUID()})));
  assert.throws(()=>runtime.text('save_text_draft',{...args,canonical_request:'{}'}));
  for(const name of ['publish_site','owner_workspace_setup','staging_workspace_setup','apply_business_grant'])
    assert.throws(()=>runtime.text(name,{}),/INVALID_INPUT/);
});

function reviewSource(name){
  const sql=readFileSync(new URL('../supabase/candidates/staging-offline/workspace-'+name+'.sql.in',import.meta.url),'utf8');
  const body=sql.replace(/^--.*$/gm,'').trim();
  assert.match(body,/^BEGIN(?: READ ONLY)?;\s*DO \$offline\$ BEGIN RAISE EXCEPTION 'OFFLINE_REVIEW_ONLY'; END \$offline\$;/);
  assert.match(body,/ROLLBACK;$/);
  assert.doesNotMatch(body,/\b(?:COMMIT|TRUNCATE|DROP|DELETE)\b|SET enabled\s*=\s*true/i);
  assert.ok(body.includes('__STAGING_PG_VERSION__')&&body.includes('__STAGING_PROJECT_REF__'));
  return body;
}

test('SQL source only scopes setup writes to three Owner tables and keeps the gate locked',()=>{
  const activation=reviewSource('activation'),acl=reviewSource('access');
  assert.match(activation,/current_user<>'ecv_staging_setup_writer'/);
  assert.match(activation,/VALUES\(actor.uid,actor.sid,workspace,request_key,digest,site_name\)/);
  assert.match(acl,/CREATE ROLE ecv_staging_setup_writer NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS/);
  assert.match(acl,/GRANT EXECUTE ON FUNCTION goal_c_r3_api.staging_workspace_setup\(text,jsonb\) TO goal_c_r3_probe_request;/);
  assert.doesNotMatch(acl,/GRANT (?:ALL|.* TO (?:anon|authenticated|service_role|PUBLIC)\b)/i);
  const inserts=[...acl.matchAll(/CREATE POLICY \w+ ON (\S+) FOR INSERT TO ecv_staging_setup_writer([^;]+);/g)];
  assert.deepEqual(inserts.map(row=>row[1]),['site_data.site_domains','site_data.site_settings','site_private.staging_setup_receipts']);
  for(const [,,guard] of inserts){
    assert.match(guard,/business_site_complete\(site_id\)/);
    assert.match(guard,/business_qualified\(\)/);
    assert.match(guard,/staging_setup_runtime WHERE singleton AND enabled/);
  }
  assert.match(acl,/staging_gate_lock[^;]+WITH CHECK\(false\)/);
  assert.match(acl,/staging_operator_stop[^;]+WITH CHECK\(NOT enabled\)/);
  assert.match(acl,/REVOKE USAGE,CREATE ON SCHEMA goal_c_r3_api FROM ecv_staging_setup_writer/);
});

test('SQL operator sources keep stop, independent readback and original receipt matching separate',()=>{
  const stop=reviewSource('stop'),readback=reviewSource('readback'),receipt=reviewSource('reconcile');
  assert.match(stop,/UPDATE site_private.staging_setup_runtime SET enabled=false WHERE singleton/);
  assert.match(stop,/IF NOT FOUND OR NOT EXISTS/);
  for(const source of [readback,receipt]){
    assert.match(source,/^BEGIN READ ONLY;/);
    assert.doesNotMatch(source,/\b(?:INSERT|UPDATE|GRANT|ALTER|REVOKE)\b/i);
  }
  assert.match(readback,/staging_setup_runtime WHERE singleton AND NOT enabled/);
  assert.match(readback,/NOT EXISTS\(SELECT FROM pg_stat_activity/);
  for(const key of ['OWNER','SESSION','SITE','REQUEST','FINGERPRINT'])assert.ok(receipt.includes('__ORIGINAL_'+key+'__'));
  assert.match(receipt,/THEN 'receipt_matched' ELSE 'unknown'/);
});

test('offline stop uses a temporary non-login role and readback requires every role',()=>{
  const acl=reviewSource('access'),stop=reviewSource('stop'),readback=reviewSource('readback');
  assert.doesNotMatch(acl,/GRANT [^;]*UPDATE[^;]* TO postgres;/i);
  assert.match(acl,/CREATE ROLE ecv_staging_setup_stop NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS/);
  assert.match(acl,/has_column_privilege\(writer,'site_private.staging_setup_receipts','original_sid','SELECT'\)/);
  assert.doesNotMatch(reviewSource('activation'),/SELECT \* INTO receipt/);
  assert.match(stop,/SET LOCAL ROLE ecv_staging_setup_stop;[\s\S]*UPDATE site_private.staging_setup_runtime SET enabled=false[\s\S]*RESET ROLE;\s*REVOKE ecv_staging_setup_stop FROM postgres/);
  for(const role of ['goal_c_r3_probe_api','goal_c_r3_probe_verifier','goal_c_r3_probe_registrar',
    'goal_c_r3_probe_request','ecv_staging_setup_writer','ecv_staging_setup_stop']){
    assert.ok(readback.includes("('"+role+"')"));
  }
  assert.match(readback,/r.oid IS NULL OR r.rolcanlogin/);
  assert.match(readback,/usename IN \(SELECT name FROM expected\)/);
  for(const permission of ['SET','USAGE']){
    assert.ok(readback.includes("NOT pg_has_role('goal_c_r3_probe_api','goal_c_r3_probe_request','"+permission+"')"));
  }
});
