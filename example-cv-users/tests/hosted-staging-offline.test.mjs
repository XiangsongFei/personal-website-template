import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {clientFingerprint} from '../ops/sgp1/receiver-credentials.mjs';
import {ownerQualificationPaths} from '../lib/business/owner-qualification-contract.mjs';
import {TARGET} from '../lib/config.ts';
import {composeClosedStaging,hostedSetupPolicy} from '../lib/hosted-staging-offline.ts';
import {setupFingerprint} from '../lib/site/owner-setup-contract.ts';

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
