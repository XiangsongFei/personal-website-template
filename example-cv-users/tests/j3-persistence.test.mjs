import assert from 'node:assert/strict';
import {test} from 'node:test';
import {verifyJ3Concurrency} from '../scripts/j3/concurrency.mjs';
import {runJ3Program} from '../scripts/j3/program.mjs';
import {runJ3Persistence} from '../scripts/j3/persistence.mjs';
import {acceptanceRouteLimit,createAcceptanceMeter} from '../scripts/j3-j4/plan.mjs';
import {introductionPath} from '../lib/editor/introduction-dto.ts';
import {repeatableTextSections,resumeTextPath,textSections} from '../lib/editor/resume-text.ts';
import {TEST_ORIGIN,TEST_PASSWORD} from './auth-fixture.mjs';
import {introductionRuntime} from './fixtures/introduction-rpc.mjs';
import {request} from './helpers.mjs';
import {runtime} from './runtime.mjs';

async function fixture(t){
  const meter=createAcceptanceMeter('J3');
  const directory=process.env.J3_REHEARSAL_DIST??'dist';
  const jar=new Map(),observations=[],journal=[],calls=[];
  const scenario=await introductionRuntime({combinedText:true,receiptRecovery:true,
    passwordSession(email,{access_token}) {
      jar.set(email,JSON.parse(Buffer.from(access_token.split('.')[1],'base64url')));
    },
    makeRuntime:(options)=>runtime(options,directory),
  });
  t.after(()=>scenario.mf.dispose());
  const owners=[];
  for(const [index,label] of ['a','b'].entries()){
    const email='user-'+label+'@example.invalid';
    const owner={...scenario,jar:new Map()};
    assert.equal((await request(owner,'login',{email,password:TEST_PASSWORD})).status,200);
    const cookie=[...owner.jar].map(([key,value])=>key+'='+value).join('; ');
    const response=await scenario.mf.dispatchFetch(TEST_ORIGIN+'/dashboard/editor',{method:'HEAD',headers:{Cookie:cookie}});
    assert.equal(response.status,200);
    const scope=response.headers.get('x-workspace-draft-scope');
    const claims=jar.get(email);
    owners.push({uid:claims.sub,sid:claims.session_id,site:scenario.siteIds[index],cookie,scope});
  }
  const dispatch=async(route,actor,path,body)=>{
    calls.push({route,path,uid:actor.uid,sid:actor.sid,body});
    const response=await scenario.mf.dispatchFetch(TEST_ORIGIN+path,{
      method:body?'POST':'GET',
      headers:{Cookie:actor.cookie,'X-Workspace-Draft-Scope':actor.scope,
        ...(body?{Origin:TEST_ORIGIN,'Content-Type':'application/json'}:{})},
      ...(body?{body:JSON.stringify(body)}:{})});
    assert.equal(response.headers.get('cache-control'),'private, no-store');
    return {status:response.status,value:await response.json()};
  };
  const transport=(route,...args)=>{meter.take(acceptanceRouteLimit(route));return dispatch(route,...args);};
  const io={owners,transport,freeze:()=>meter.freeze(),record:entry=>journal.push(entry),
    confirmReceipt(metadata){
      meter.take({sql:1});
      observations.push(metadata);
      const site=scenario.sites.get(metadata.uid);
      return site.site_id===metadata.siteId&&site.operations.some(row=>row.request_id===metadata.requestId&&
        row.actor_uid===metadata.uid&&row.actor_sid===metadata.sid&&row.payload_digest===metadata.digest);
    },
  };
  return {io,scenario,observations,journal,calls,meter,dispatch};
}

test('J3 Worker rehearsal saves all ten modules for each Owner and checks private previews and record revisions',async t=>{
  const {io,scenario,journal,calls,meter}=await fixture(t);
  const result=await runJ3Persistence(io);
  assert.equal(result.confirmed.length,25);
  assert.equal(scenario.textFixture.writes,23);
  assert.equal(scenario.sites.get(io.owners[0].uid).draft_revision,1);
  assert.equal(scenario.sites.get(io.owners[1].uid).draft_revision,1);
  assert.deepEqual(result.saved.map(row=>row.siteId),io.owners.map(actor=>actor.site));
  for(const [index,resultSite] of result.saved.entries()){
    assert.equal(resultSite.introduction,1);
    for(const section of textSections)assert.equal(resultSite.sections[section],index===0&&repeatableTextSections.includes(section)?2:1);
  }
  const revisions=calls.filter(row=>row.path===resumeTextPath+'/save'&&row.uid===io.owners[0].uid);
  for(const section of repeatableTextSections){
    const [first,last]=revisions.filter(row=>row.body.section===section).map(row=>row.body.content.entries);
    assert.deepEqual(last.map(({id,position})=>({id,position})),[{id:first[2].id,position:0},{id:first[0].id,position:1}]);
  }
  assert.equal(journal.length,50);
  assert.equal(meter.snapshot().normal.workerWrites,25);
  assert.equal(meter.snapshot().reserve.protectedHttp,0);
});

for(const independent of [true,false])test('J3 stops on a lost Introduction response with independent proof '+independent,async t=>{
  const {io,scenario,observations,calls,journal,meter}=await fixture(t);
  scenario.controls.lost=true;
  const original=io.confirmReceipt;
  io.confirmReceipt=metadata=>{assert.equal(original(metadata),true);return independent;};
  await assert.rejects(runJ3Persistence(io),{status:independent?'STOP':'UNKNOWN'});
  const writes=calls.filter(row=>row.route==='introductionSave'||row.route==='textSave');
  assert.equal(writes.length,1);
  assert.equal(writes[0].path,introductionPath);
  assert.equal(scenario.textFixture.writes,0);
  assert.equal(calls.at(-1).path,resumeTextPath+'/introduction-receipt');
  const {uid,sid,...key}=observations[0];
  assert.deepEqual(calls.at(-1),{route:'originalTextRead',path:resumeTextPath+'/introduction-receipt',uid,sid,body:key});
  assert.equal(journal.at(-1).outcome,independent?'reconciled':'UNKNOWN');
  assert.equal(meter.snapshot().phase,'reserve');
  assert.equal(meter.snapshot().reserve.workerWrites,0);
  assert.equal(meter.snapshot().reserve.keyReads,1);
});


test('J3 controller runs the Worker matrix only after closed verification, then checks independent teardown',async t=>{
  const {io,dispatch}=await fixture(t);
  const order=[];
  const mark=(label,returned,vector={sql:1})=>charge=>{order.push(label);charge(vector);return returned;};
  const closedWitness={
    businessAndTextClosed:true,validatedLatches:2,activeGrants:0,activeGenerations:0,sessions:0,refreshTokens:0,
    otherConnections:0,openLoginRoles:0,textPublicCallable:false,rpcExecuteGrants:0,
  };
  const driver={
    installClosed:mark('install',true),
    bootstrapOwners:mark('owners',io.owners),
    exposeAndVerifyClosed:mark('cache',true),
    openText:mark('open',{qualified:true,expiresAt:120_000}),
    textRequest:(charge,route,...args)=>{charge(acceptanceRouteLimit(route));return dispatch(route,...args);},
    verifyPersisted:(charge,proof)=>{
      assert.equal(proof.confirmed.length,25);
      return mark('readback',true)(charge);
    },
    verifyConcurrency:mark('cas',true),
    verifyBrowserAndPreview:mark('browser',true),
    verifyRevocation:mark('revocation',true),
    closeAuthority:mark('close',true,{sql:1,safetyMutations:1}),
    drainServices:mark('drain',true),
    clearSessions:mark('clear',true,{sql:1,safetyMutations:1}),
    observeClosure:mark('observe',closedWitness),
    stopResources:({removalAllowed})=>{assert.equal(removalAllowed,true);order.push('stop');return true;},
  };
  const done=await runJ3Program(driver,{wall:()=>1000});
  assert.equal(done.success,true);
  assert.deepEqual(order,['install','owners','cache','open','readback','cas','browser','revocation','close','drain','clear','observe','stop']);
  assert.equal(done.meter.normal.workerWrites,25);
  assert.equal(done.meter.reserve.safetyMutations,2);
  assert.equal(done.meter.reserve.workerWrites,0);
});

test('J3 controller closes after a failed preflight and forces owned process teardown after safety timer expiry',async()=>{
  let milliseconds=0;
  const order=[];
  const driver={installClosed(){order.push('install');return false;},closeAuthority(charge){
    order.push('close');
    charge({sql:1,safetyMutations:1});
    milliseconds+=60_000*60;
    throw Error('fixture: denial');
  },drainServices(){order.push('drain');return true;},clearSessions(charge){
    order.push('clear');charge({sql:1,safetyMutations:1});
  },observeClosure(){order.push('observe');return false;},stopResources({removalAllowed}){assert.equal(removalAllowed,false);order.push('stop');return true;}};
  const result=await runJ3Program(driver,{monotonic:()=>milliseconds});
  assert.deepEqual(order,['install','close','drain','clear','observe','stop']);
  assert.equal(result.success,false);
  assert.deepEqual(result.failure,{step:'install-closed',status:'STOP'});
  assert.equal(result.cleanup.clearSessions,false);
  assert.equal(result.cleanup.stopResources,true);
  assert.equal(result.meter.reserve.safetyMutations,1);
});

test('J3 independent receipt observer is read-only, fenced and requires every exact key',async()=>{
  const {observeJ3Receipts,verifyJ3Receipts}=await import('../scripts/j3/observe-receipts.mjs');
  const target={run:'j3-'+'e'.repeat(16),identity:'c'.repeat(64)};
  const distinct=()=>Array.from({length:4},()=>crypto.randomUUID());
  const keys=['profile','introduction'].map(section=>{
    const [siteId,requestId,uid,sid]=distinct();
    return {section,siteId,requestId,uid,sid,digest:'9'.repeat(64),expectedRevision:0};
  });
  const sql=observeJ3Receipts(target,keys);
  assert.match(sql,/^BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;/);
  assert.match(sql,/J3_WINDOW_TARGET_DRIFT/);
  assert.match(sql,/actor_session_id.*payload_digest/);
  assert.match(sql,/s3-s4-joint|resume_text_receipts/);
  assert.doesNotMatch(sql,/GRANT EXECUTE|INSERT INTO|DELETE FROM/);
  const committed=keys.map(key=>key.requestId);
  assert.equal(verifyJ3Receipts(keys,{committed,outbox:0,published:0}),true);
  assert.equal(verifyJ3Receipts(keys,{committed:committed.slice(1),outbox:0,published:0}),false);
  assert.throws(()=>verifyJ3Receipts(keys,{committed,outbox:1,published:0}),/J3_RECEIPT_OUTBOX/);
  assert.throws(()=>observeJ3Receipts(target,[{...keys[0],digest:"'"}]),/J3_RECEIPT_DIGEST/);
});


for(const lost of [false,true])test('J3 real Worker CAS and original replay, lost reply='+lost,async t=>{
  const {io,scenario,meter,journal,calls}=await fixture(t);
  await runJ3Persistence(io);
  scenario.textFixture.controls.lost=lost;
  const observe=attempts=>{
    meter.take({sql:1});
    const committed=attempts.filter(key=>{
      const row=scenario.textFixture.receipts.get(key.siteId+':'+key.section+':'+key.requestId);
      return row?.sid===key.sid&&row?.basis===key.expectedRevision&&row?.value.digest===key.digest;
    }).map(key=>key.requestId).sort();
    return {committed,outbox:0,published:0};
  };
  const check=verifyJ3Concurrency({actor:io.owners[0],transport:io.transport,observe,freeze:io.freeze,record:io.record});
  if(lost){
    await assert.rejects(check,{status:'UNKNOWN'});
    assert.equal(meter.snapshot().reserve.keyReads,1);
    assert.equal(journal.at(-1).outcome,'reconciled');
    assert.equal(calls.at(-1).route,'originalTextRead');
  }else{
    assert.equal(await check,true);
    assert.equal(journal.at(-1).outcome,'same-key-replay-confirmed');
  }
  assert.equal(scenario.textFixture.writes,24);
});
