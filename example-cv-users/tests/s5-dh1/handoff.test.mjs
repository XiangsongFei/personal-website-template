import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as id} from 'node:crypto';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setupFingerprint} from '../../lib/site/owner-setup-contract.ts';
import {siteScope,setupReceiver,registeredSites,registrationArgs,readMappings,stopArgs} from '../../scripts/s5/dh1/activation.mjs';
import {reservations} from '../../scripts/s5/dh1/journal.mjs';
import {releaseReceiver,deliver} from '../../scripts/s5/dh1/release.mjs';
import {uploadPlan,hostedWitness} from '../../scripts/s5/dh1/storage.mjs';
import {ASSET_BUCKET} from '../../lib/business/asset-protocol.mjs';
import {nativeStorageRegistryRole} from '../../lib/assets/postgres-native-witness.node.mjs';
import {visitors} from '../../scripts/s5/dh1/visitor.mjs';
import {digest} from '../../scripts/j2/directory.mjs';
import {label} from '../../scripts/s5/pair/window.mjs';

const signal=new AbortController().signal;
async function pair(t){
  const args={slug:'alice',contentLanguage:'zh',name:'Alice',requestId:id()};
  const target={windowId:id(),workerVersion:id(),target:'unit-only',from:Date.now()-2000,until:Date.now()+60000,
    live(){assert.ok(Date.now()<target.until);}};
  const start=siteScope(target,[{slot:1,uid:id(),siteId:id(),slug:'alice',requestId:args.requestId,fingerprint:await setupFingerprint(args)},
    {slot:2,uid:id(),siteId:id(),slug:'bob',requestId:id(),fingerprint:label('bob')}]);
  const rows=start.sites.map(s=>({site_id:s.siteId,owner_id:s.ownerId,domain_id:id(),slot:s.slot,
    request_id:s.requestId,fingerprint:s.fingerprint,hostname:s.hostname,state:'unpublished',publication_revision:'0',
    snapshot_id:null,default_locale:'zh',database_cut:'1:1:'}));
  const scope=registeredSites(start,rows);
  const records=scope.sites.map(s=>({...s,windowId:target.windowId,target:target.target,workerVersion:target.workerVersion,
    bindingId:id(),verifiedAt:new Date().toISOString(),kind:'isolated-host',closedStatus:421,verified:true}));
  const live=records.map(r=>({...r,enabled:true,totalEnabled:2,exactMillis:true,defaultOff:true}));
  const bound=readMappings(scope,records,live);
  const [alice,bob]=bound.sites;
  const who={uid:alice.ownerId,session_id:id()};
  const grant={...live[0],uid:who.uid,sid:who.session_id,grantId:id(),active:true,publishEnabled:true,
    approvedUntil:target.until,expiresAt:target.until};
  const root=await mkdtemp(join(tmpdir(),'dh1-unit-'));
  t.after(()=>rm(root,{recursive:true}));
  const dir=join(root,target.windowId);
  await mkdir(dir,{mode:0o700});
  return {start,scope,records,rows,live,bound,who,alice,bob,grant,args,dir,log:await reservations(bound,dir)};
}

test('two stopped V5 activations retain original owner, test host, cut and exact suspension generation',async t=>{
  const {scope,records,rows,start,live,alice}=await pair(t);
  assert.equal(JSON.parse(registrationArgs(scope,records)[0])[0].hostname,'alice.sites.example.test');
  for(const change of [{owner_id:rows[1].owner_id},{database_cut:'other'},{state:'published'},
    {hostname:'alice.sites.example-cv.com'},{request_id:id()}]){
    assert.throws(()=>registeredSites(start,[{...rows[0],...change},rows[1]]));
  }
  assert.throws(()=>registrationArgs(scope,[records[0],{...records[1],kind:'custom-domain'}]));
  assert.throws(()=>readMappings(scope,records,[live[0],{...live[1],bindingId:id()}]));
  assert.equal(stopArgs(scope,records[0],live[0])[0],alice.siteId);
  assert.throws(()=>stopArgs(scope,records[0],live[1]));
  assert.throws(()=>stopArgs(scope,{...records[0],target:'other'},live[0]));
});

test('setup only submits the approved voluntary call once, then uses resolve',async t=>{
  const {bound,grant,args,who,alice,log}=await pair(t);
  const calls=[];
  const setup=setupReceiver(bound,{readAdmission:async()=>grant,claim:log.setup,exchange:async(name,call)=>{
    assert.equal(name,'staging_workspace_setup');calls.push(call.action);
    return {state:'created',requestId:args.requestId,siteId:alice.siteId};
  }});
  await assert.rejects(setup(who,{action:'create',args:{...args,name:'changed'}},signal));
  await setup(who,{action:'create',args},signal);
  await assert.rejects(setup(who,{action:'create',args},signal),{code:'EEXIST'});
  await setup(who,{action:'resolve',args:{requestId:args.requestId,fingerprint:alice.fingerprint}},signal);
  assert.deepEqual(calls,['create','resolve']);
});

test('release admission checks owner and live generation again after reservation',async t=>{
  const {bound,grant,who,alice,bob}=await pair(t);
  let calls=0;
  const run=releaseReceiver(bound,{readAdmission:async()=>grant,reserve:async()=>{grant.publishEnabled=false;return true;},
    exchange:async()=>{calls++;throw Error('unexpected');}});
  const body={target:alice.siteId,view_key:'submit',command:{action:'publish',sourceVersionId:id(),requestId:id(),publicationRevision:0}};
  await assert.rejects(run(who,{...body,target:bob.siteId},signal));
  await assert.rejects(run(who,body,signal));
  assert.equal(calls,0);
});

test('uncertain intents survive reopening, and only observed completion unlocks the next step',async t=>{
  const {bound,log,dir,alice}=await pair(t);
  const requestId=id(),eventId=id();
  const item={windowId:bound.windowId,step:1,siteId:alice.siteId,command:{requestId}};
  await log.release(item,signal);
  const reopened=await reservations(bound,dir);
  await assert.rejects(reopened.release(item,signal),{code:'EEXIST'});
  const event={...item,requestId,eventId,digest:label('event')};
  await assert.rejects(reopened.event({...event,requestId:id()},signal));
  await assert.rejects(reopened.event({...event,command:{requestId,sourceVersionId:id()}},signal));
  await reopened.event(event,signal);
  await assert.rejects(reopened.done({...event,eventId:id()},signal));
  await assert.rejects(reopened.release({...item,step:2},signal),{code:'ENOENT'});
  await reopened.done(event,signal);
  await reopened.release({...item,step:2},signal);
});

test('six exact PNG intents, no Bob replacement, seventh asset or cross-site reuse',async t=>{
  const {bound,alice,bob}=await pair(t);
  const items=[alice,bob,alice].flatMap(({siteId},i)=>['avatar','image'].map(kind=>({
    siteId,kind,requestId:id(),size:12,sha256:label(id()),edition:i===2?2:1})));
  const select=uploadPlan(bound,items);
  for(const x of items)assert.equal(select(x).siteId,x.siteId);
  assert.throws(()=>select({...items[0],siteId:bob.siteId}));
  assert.throws(()=>uploadPlan(bound,[...items,items[0]]));
  assert.throws(()=>uploadPlan(bound,items.map(x=>x.edition===2?{...x,siteId:bob.siteId}:x)));
});

test('native witness needs independent request, caller and committed registry evidence',async t=>{
  const {bound,alice}=await pair(t);
  const input={requestId:id(),leaseId:id(),objectKey:alice.siteId+'/'+id()+'/'+id()+'.png',operation:'create'};
  const common={...input,uid:id(),sid:id(),nativeVersion:id(),target:bound.target,bucket:ASSET_BUCKET};
  const http={...common,status:201,method:'POST',noCache:true};
  const db={...common,sessionUser:'supabase_storage_admin',effectiveRole:'authenticated',allowed:true,
    type:'caller',nativeVersion:null,xid:'4294967301'};
  const reg={...common,sessionUser:'supabase_storage_admin',effectiveRole:nativeStorageRegistryRole,
    type:'registry',xid:db.xid};
  const row={ownerUid:db.uid,version:reg.nativeVersion,xmin:'5',committed:true};
  const prove=hostedWitness(bound,{gateway:async()=>[http],policy:async()=>[db,reg],committed:async()=>[row]});
  assert.equal((await prove(input,signal)).committed,true);
  for(const [obj,k,v] of [[db,'xid','99'],[http,'noCache',false],[db,'requestId',id()],[row,'committed',false],
    [reg,'effectiveRole','authenticated'],[reg,'xid','5'],[http,'uid',id()]]){
    const prior=obj[k];obj[k]=v;
    await assert.rejects(prove(input,signal));obj[k]=prior;
  }
});

test('both sites through exact five transitions use the existing consumer, one delivery per event',async t=>{
  const {bound,log,alice,bob}=await pair(t);
  let calls=0;
  for(const [site,revision,action] of [[alice,1,'publish'],[bob,1,'publish'],[alice,2,'publish'],[alice,3,'withdraw'],[bob,2,'withdraw']]){
    const siteId=site.siteId,requestId=id(),eventId=id(),publish=action==='publish';
    const who={uid:site.ownerId,session_id:id()};
    const command={requestId,publicationRevision:revision-1,action,sourceVersionId:publish?id():null};
    const snapshotId=publish?id():null,eventType=publish?'published':'unpublished';
    const reply={state:'confirmed',receipt:{site_id:siteId,requestId,digest:label(requestId),changed:true,pointer:{revision,snapshotId}}};
    const run=releaseReceiver(bound,{readAdmission:async()=>({...bound.generation(siteId),active:true,publishEnabled:true,
      target:bound.target,siteId,slot:site.slot,windowId:bound.windowId,approvedUntil:bound.until,workerVersion:bound.workerVersion,
      expiresAt:bound.until,uid:who.uid,sid:who.session_id,grantId:id()}),reserve:log.release,
      exchange:async route=>{assert.equal(route,'staging_site_release');return reply;}});
    await run(who,{target:siteId,view_key:'submit',command},signal);
    const event={id:eventId,site_id:siteId,publication_revision:revision,event_type:eventType,state:'pending',
      dispatch_started_at:null,lease_generation:0};
    let bodySHA256;
    const deps={claim:log.event,done:log.done,readEvent:async()=>({reply,state:'pending',siteId,eventId,eventType,requestId,revision}),
      async query(sql,[,worker,token,generation]){
        const result=sql.includes('read_text_outbox_publication(')?{publication_revision:revision,state:eventType}
          :sql.includes('read_text_outbox(')?event
          :sql.includes('claim_text_outbox(')?{claimed:true,record:{...event,state:'leased',lease_owner:worker,lease_token:token,lease_generation:generation+1,lease_until:20000}}
          :sql.includes('start_text_outbox(')?{...event,state:'leased',lease_owner:worker,lease_token:token,lease_generation:generation,lease_until:20000,dispatch_started_at:1}
          :sql.includes('finish_text_outbox(')?{...event,state:'delivered'}:null;
        assert.ok(result);return [{result}];
      },
      async send(body){calls++;bodySHA256=label(JSON.stringify(body));},
      readAck:async()=>({dispatchState:'delivered',currentRevision:revision,currentState:eventType,currentSnapshot:snapshotId,
        invalidation:{eventId,observedRevision:revision,bodySHA256},reply})};
    const receipt={target:siteId,view_key:'receipt',command};
    await deliver(bound,deps,receipt,signal);
    await assert.rejects(deliver(bound,deps,receipt,signal),{code:'EEXIST'});
  }
  assert.equal(calls,5);
});

test('media delivery checks the live generation again after the fixed read',async t=>{
  const {bound,alice}=await pair(t);
  const {siteId,hostname,ownerId,domainId}=alice;
  const referenceId=id(),snapshotId=id(),assetId=id(),version=id();
  const release={origin:'https://'+hostname,siteId,snapshotId,publicationRevision:1,
    snapshot:{material:{files:[{kind:'avatar',slot:'avatar',assetId,objectVersion:id(),nativeVersion:version,size:5,sha256:label('bytes')}]}},
    references:[{slot:'avatar',referenceId}]};
  const row={...bound.generation(siteId),target:bound.target,windowId:bound.windowId,workerVersion:bound.workerVersion,
    complete:true,siteId,domainId,ownerId,hostname,observedRevision:1,publicationRevision:1,snapshotId,state:'published',
    materialDigest:digest([release.snapshot,release.references])};
  const binding=visitors(bound,{queryReadOnly:async()=>[{release}],readCheckpoint:async()=>row,
    readPinned:async()=>{row.enabled=false;return Buffer.from('bytes');}});
  const req={siteId,assetId,hostname,version,referenceId,snapshotId,publicationRevision:1};
  await assert.rejects(binding.bytes({...req,version:id()},signal));
  await assert.rejects(binding.bytes(req,signal),{code:'PT404'});
  row.enabled=true;
  const altered=visitors(bound,{queryReadOnly:async()=>[{release}],readCheckpoint:async()=>row,
    readPinned:async()=>Buffer.from('other')});
  await assert.rejects(altered.bytes(req,signal));
});

test('expired grant or mismatched upload bytes do not spend an image reservation',async t=>{
  const {privateBucket}=await import('../../scripts/s5/dh1/storage.mjs');
  const {bound,alice,who,grant}=await pair(t);
  let reserved=0;
  const fail=()=>assert.fail('no transport before qualification');
  const transport=privateBucket({...bound,storageOrigin:'https://unit-only.supabase.co'},{
    publishableKey:'sb_publishable_offline',issue:fail,witness:()=>assert.fail(),readCheckpoint:fail,
    fetcher:fail,proof:fail,plan:x=>x,reserve:async()=>{reserved++;return true;},
    readAdmission:async()=>({...grant,expiresAt:0}),
  });
  const actor={siteId:alice.siteId,uid:who.uid,sid:who.session_id,grantId:grant.grantId};
  const asset={siteId:alice.siteId,id:id(),objectVersion:id(),size:5,sha256:label('bytes')};
  for(const data of ['bytes','other']){
    await assert.rejects(transport.writeAndVerify(actor,asset,{bytes:Buffer.from(data)},signal));
  }
  assert.equal(reserved,0);
});
