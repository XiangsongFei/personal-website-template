import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';
import {resumeTextPath,textCommand,textCommandDigest} from '../lib/editor/resume-text.ts';
import {createJ3BrowserWrites} from '../scripts/j3/browser-writes.mjs';
import {sampleText} from '../scripts/s47/full-text.mjs';

function setup(options={}){
  const origin='https://localhost:19341';
  const actor={label:'alice',uid:randomUUID(),sid:randomUUID(),site:randomUUID(),scope:'a'.repeat(64),
    cookie:'__Host-ecv-users-session=browser-fixture'};
  const baseline={siteId:actor.site,section:'profile',revision:7,content:sampleText('profile')};
  const writes=createJ3BrowserWrites({actor,baseline,origin,dualTab:false,charge(){},freeze(){},record(){},
    observe(){return {committed:[],outbox:0,published:0};},lookup(){return {status:503};},...options});
  const command=textCommand({siteId:actor.site,section:'profile',expectedRevision:baseline.revision,
    content:writes.snapshot.content,requestId:randomUUID()});
  function request(fields={},headers={}){
    return {url:new URL(origin+resumeTextPath+'/save'),headers:new Headers({origin,cookie:actor.cookie,
      'content-type':'application/json',[workspaceScopeHeader]:actor.scope,...headers}),
    body:new Response(JSON.stringify({...command,...fields})).body};
  }
  return {actor,baseline,writes,command,request};
}

test('J3 browser saves require the original session, precise module and current planned basis',async()=>{
  const dispatch=()=>assert.fail('an unbound command reached the Worker');
  const {writes,request}=setup();
  await assert.rejects(writes.dispatch(request({}, {cookie:'__Host-ecv-users-session=foreign-fixture'}),dispatch),
    /J3_BROWSER_SAVE_COOKIE/);
  await assert.rejects(writes.dispatch(request({siteId:randomUUID()}),dispatch),/J3_BROWSER_SAVE_TARGET/);
  await assert.rejects(writes.dispatch(request({expectedRevision:1}),dispatch),/J3_BROWSER_SAVE_BASIS/);
  assert.equal(writes.failure(),undefined);
});

test('J3 browser lost reply freezes before exact key reconciliation and forbids another dispatch',async()=>{
  const events=[];
  let successful,original;
  const {actor,writes,command,request}=setup({
    freeze(){events.push('freeze');},
    record(entry){events.push(entry.outcome);successful=entry;},
    observe(rows){
      events.push('observe');
      assert.equal(rows.length,1);
      assert.deepEqual(rows[0],original);
      return {committed:[rows[0].requestId],outbox:0,published:0};
    },
    lookup(path,key){
      events.push('lookup');
      assert.equal(path,resumeTextPath+'/operation');
      const {uid,sid,...receiptKey}=original;
      assert.equal(uid,actor.uid);
      assert.equal(sid,actor.sid);
      assert.deepEqual(key,receiptKey);
      return {status:200,value:{state:'saved',requestId:key.requestId,digest:key.digest,snapshot:writes.snapshot}};
    },
  });
  original={siteId:actor.site,section:'profile',requestId:command.requestId,expectedRevision:command.expectedRevision,
    digest:await textCommandDigest(command),uid:actor.uid,sid:actor.sid};
  const forward=async bytes=>{
    events.push('dispatch');
    assert.deepEqual(JSON.parse(bytes.toString()),command);
    throw Error('synthetic transport interruption');
  };
  await assert.rejects(writes.dispatch(request(),forward),error=>error.status==='UNKNOWN');
  assert.deepEqual(events,['pending','dispatch','freeze','UNKNOWN','observe','lookup','reconciled']);
  assert.equal(successful.requestId,command.requestId);
  await assert.rejects(writes.dispatch(request({requestId:randomUUID()}),()=>assert.fail('dispatch after freeze')),
    /J3_BROWSER_SAVE_ADMISSION/);
});

test('J3 browser shutdown releases the held response and waits for a dispatched save to settle',async()=>{
  let resolve;
  const presented=new Promise(set=>{resolve=set;});
  const steps=[];
  const {writes,command,request}=setup({record(entry){steps.push(entry.outcome);}});
  const receipt={state:'saved',requestId:command.requestId,digest:await textCommandDigest(command),snapshot:writes.snapshot};
  const inFlight=writes.dispatch(request(),async()=>{
    resolve();
    return Response.json(receipt);
  });
  await presented;
  assert.deepEqual(steps,['pending']);
  await writes.stop();
  assert.deepEqual(steps,['pending','confirmed']);
  assert.deepEqual(await (await inFlight).json(),receipt);
  await assert.rejects(writes.dispatch(request(),()=>assert.fail('dispatch after stop')),/J3_BROWSER_SAVE_ADMISSION/);
});
