import assert from 'node:assert/strict';
import test from 'node:test';
import {actionFor,changeExample,exampleDraft,examplePreview,exampleScenario,exampleStatus,initialExample,publicationStates} from '../lib/publication/model.ts';
import {anonymousPublication,candidatePublication,preparePublication,publicationBasis,publicationStatus,readOwnerPublication,reconcilePublication} from '../lib/publication/transaction.ts';
import {resumePreviewSource} from '../lib/editor/resume-preview-source.ts';

function fixture(origin='https://alice.example.invalid'){
  const saved=exampleDraft(1);
  const scope={uid:crypto.randomUUID(),sid:crypto.randomUUID(),siteId:saved.siteId};
  const authority={gate:true,owner:true,session:true,grant:true,publication:true};
  let db={pointer:{revision:0,snapshotId:null},snapshots:[],receipts:[],event:[],outbox:[]};
  let address={siteId:saved.siteId,origin};
  let failAfterWrite=false, expiredBeforeCommit=false, tail=Promise.resolve();
  const repo={
    async transaction(site,run){
      const previous=tail;
      let release;
      tail=new Promise(resolve=>{release=resolve;});
      await previous;
      try{
        const staged=structuredClone(db);
        const tx={
          authorize:async actor=>Object.values(authority).every(Boolean)&&site===scope.siteId&&
            actor.uid===scope.uid&&actor.sid===scope.sid,
          saved:async()=>structuredClone(saved),
          pointer:async()=>staged.pointer,
          verifiedAddress:async()=>address,
          snapshot:async id=>staged.snapshots.find(s=>s.id===id)??null,
          existingSnapshot:async source=>staged.snapshots.find(s=>JSON.stringify(s.saved)===JSON.stringify(source))??null,
          receipt:async(uid,sid,id)=>staged.receipts.find(r=>r.uid===uid&&r.sid===sid&&r.receipt.requestId===id)?.receipt??null,
          async persist({receipt,snapshot,event,outbox}){
            staged.receipts.push({...scope,receipt});
            staged.pointer=receipt.pointer;
            if(snapshot)staged.snapshots.push(snapshot);
            if(event){staged.event.push(event);staged.outbox.push(outbox);}
            if(failAfterWrite)throw Error('INJECTED');
            if(expiredBeforeCommit)authority.publication=false;
          },
        };
        const result=await run(tx);
        db=staged;
        return structuredClone(result);
      }finally{release();}
    },
  };
  return {scope,saved,authority,address:next=>{address=next;},db:()=>structuredClone(db),capture:()=>origin&&{origin,siteId:scope.siteId,pointer:db.pointer,
    snapshot:db.snapshots.find(s=>s.id===db.pointer.snapshotId)??null},
  write:(patch={})=>({action:'publish',requestId:crypto.randomUUID(),publicationRevision:db.pointer.revision,
    expected:publicationBasis(saved),snapshotId:null,...patch}),
  withdraw:()=>({action:'withdraw',requestId:crypto.randomUUID(),publicationRevision:db.pointer.revision}),
  run:(command,by=scope)=>candidatePublication(repo,by,command),
  read:(command,by=scope)=>reconcilePublication(repo,by,command),
  status:(by=scope)=>readOwnerPublication(repo,by),
  fail:()=>{failAfterWrite=true;}, expire:()=>{expiredBeforeCommit=true;}};
}

test('demo independently models publish, update, withdrawal and republishes a marked content snapshot',()=>{
  for(const status of publicationStates)assert.equal(exampleStatus(exampleScenario(status)),status);
  const pending=exampleScenario('pending-update');
  assert.equal(pending.savedRevision,2);
  assert.equal(pending.active.introduction.revision,1);
  assert.equal(changeExample(pending,'update').active.introduction.revision,2);
  assert.equal(exampleScenario('withdrawn').revision,2);
  const first=changeExample(initialExample,'publish');
  const editing={...first,savedRevision:2};
  const old=resumePreviewSource({kind:'published',publication:examplePreview(editing)},'en');
  assert.equal(old.preview.content.introduction.en,'This is the first saved example.');
  assert.equal(actionFor(editing),'update');
  const updated=changeExample(editing,'update');
  assert.equal(updated.active.introduction.revision,2);
  const removed=changeExample(updated,'withdraw');
  assert.deepEqual(examplePreview(removed),{state:'withdrawn'});
  assert.equal(removed.savedRevision,2);
  assert.equal(actionFor(removed),'republish');
  assert.equal(changeExample(removed,'republish').revision,4);
  assert.equal(initialExample.active,null);
});

test('full source vector, CAS, idempotency and history/outbox effects share one model transaction',async()=>{
  const f=fixture();
  const intent=f.write(), committed=await f.run(intent);
  assert.equal(committed.pointer.revision,1);
  assert.deepEqual(await f.run(intent),committed);
  assert.deepEqual(await f.read(intent),{state:'confirmed',receipt:committed});
  assert.deepEqual(await f.read(f.write()),{state:'unknown'});
  assert.equal(f.db().event.length,1);
  assert.deepEqual(f.db().event[0],f.db().outbox[0].event);
  await assert.rejects(f.run({...intent,publicationRevision:1}),/IDEMPOTENCY_CONFLICT/);
  const noop=await f.run(f.write());
  assert.equal(noop.changed,false);
  assert.equal(f.db().event.length,1);
  const stale=f.write();
  const projects=f.saved.sections.find(row=>row.section==='projects');
  projects.revision++;
  assert.equal(publicationStatus(committed.pointer,f.saved,f.db().snapshots[0]),'pending-update');
  await assert.rejects(f.run(stale),/VERSION_CONFLICT/);
  const concurrent=[await f.write(),await f.write()];
  const results=await Promise.allSettled(concurrent.map(command=>f.run(command)));
  assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
  assert.match(results.find(result=>result.status==='rejected').reason.message,/VERSION_CONFLICT/);
  assert.equal(f.db().snapshots.length,2);
  assert.equal(f.db().snapshots[0].saved.sections.find(row=>row.section==='projects').revision,0);
  const removed=await f.run(f.withdraw());
  assert.equal(removed.pointer.snapshotId,null);
  assert.equal(publicationStatus(removed.pointer,f.saved,null),'withdrawn');
  assert.equal((await f.run(f.withdraw())).changed,false);
  await assert.rejects(f.run(f.write({snapshotId:committed.pointer.snapshotId,snapshotBasis:publicationBasis(f.saved)})),/BUSINESS_DENIED/);
  const republished=await f.run(f.write({snapshotId:committed.pointer.snapshotId,
    snapshotBasis:publicationBasis(f.db().snapshots[0].saved)}));
  assert.equal(republished.pointer.snapshotId,committed.pointer.snapshotId);
  assert.deepEqual(f.db().event.map(event=>event.action),['publish','update','withdraw','republish']);
  assert.equal(f.db().snapshots.length,2);
});

test('fails closed before replay and rolls back effects on failure or expired authority',async()=>{
  const f=fixture(), command=f.write();
  for(const gate of Object.keys(f.authority)){
    f.authority[gate]=false;
    await assert.rejects(f.run(command),/BUSINESS_DENIED/);
    f.authority[gate]=true;
  }
  for(const identity of ['uid','sid','siteId'])await assert.rejects(f.run(command,{...f.scope,[identity]:crypto.randomUUID()}),/BUSINESS_DENIED/);
  await assert.rejects(f.run({...command,snapshotId:crypto.randomUUID(),snapshotBasis:command.expected}),/BUSINESS_DENIED/);
  const before=f.db();
  f.fail();
  await assert.rejects(f.run(command),/INJECTED/);
  assert.deepEqual(f.db(),before);
  assert.deepEqual(await f.read(command),{state:'unknown'});
  const expiring=fixture();
  expiring.expire();
  await assert.rejects(expiring.run(expiring.write()),/BUSINESS_DENIED/);
  assert.equal(expiring.db().receipts.length,0);
  const confirmed=fixture(), accepted=confirmed.write();
  await confirmed.run(accepted);
  confirmed.authority.session=false;
  await assert.rejects(confirmed.read(accepted),/BUSINESS_DENIED/);
  const invalid=fixture();
  invalid.address(null);
  await assert.rejects(invalid.run(invalid.write()),/PUBLIC_ADDRESS_UNAVAILABLE/);
  invalid.address({siteId:invalid.scope.siteId,origin:'https://alice.example.invalid'});
  invalid.saved.sections.pop();
  await assert.rejects(invalid.run(invalid.write({expected:command.expected})),/INCOMPLETE_DRAFT/);
});

test('canonical operation digest binds site, UID, Session, action and a complete saved vector',async()=>{
  const f=fixture(), command=f.write();
  const original=await preparePublication(f.scope,command);
  assert.equal(original.digest,(await preparePublication(f.scope,{...command,
    expected:Object.fromEntries(Object.entries(command.expected).reverse())})).digest);
  assert.notEqual(original.digest,(await preparePublication({...f.scope,sid:crypto.randomUUID()},command)).digest);
  assert.notEqual(original.digest,(await preparePublication(f.scope,{...f.withdraw(),requestId:command.requestId})).digest);
  for(const expected of [{}, {...command.expected,unexpected:0}, {...command.expected,introduction:-1}])
    await assert.rejects(preparePublication(f.scope,{...command,expected}),/INVALID_INPUT/);
});

test('anonymous projection reads the live pointer per site and returns only reviewed fields with no-store',async()=>{
  const a=fixture(), b=fixture('https://bob.example.invalid');
  const bobSite=crypto.randomUUID();
  b.scope.siteId=bobSite;
  b.address({siteId:bobSite,origin:'https://bob.example.invalid'});
  b.saved.siteId=bobSite;
  b.saved.introduction.siteId=bobSite;
  for(const row of b.saved.sections)row.siteId=bobSite;
  a.saved.sections.find(row=>row.section==='links').content.shared.email='secret@example.invalid';
  await a.run(a.write());
  await b.run(b.write());
  a.saved.introduction.record.translations.en='New private draft';
  const owner=await a.status();
  assert.equal(owner.status,'published');
  const preview=resumePreviewSource({kind:'published',publication:owner.preview},'en');
  assert.equal(preview.preview.content.introduction.en,'This is the first saved example.');
  assert.equal(preview.preview.content.links.shared.email,'');
  await assert.rejects(a.status(b.scope),/BUSINESS_DENIED/);
  const read=async origin=>[a.capture(),b.capture()].find(item=>item.origin===origin)??null;
  const request=(f,options)=>new Request(f.capture().origin+'/',options);
  const response=await anonymousPublication(request(a),true,read);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('Cache-Control'),'no-store');
  assert.equal(response.headers.get('Cloudflare-CDN-Cache-Control'),'no-store');
  const body=await response.json();
  assert.deepEqual(Object.keys(body).sort(),['en','zh']);
  assert.equal(body.en.introduction,'This is the first saved example.');
  assert.ok(!JSON.stringify(body).includes('secret@example.invalid'));
  assert.deepEqual(Object.keys(body.en).sort(),['introduction','name']);
  assert.equal((await anonymousPublication(request(a),true,async()=>b.capture())).status,404);
  assert.equal((await anonymousPublication(request(a,{method:'POST'}),true,read)).status,404);
  assert.equal((await anonymousPublication(request(a),false,read)).status,404);
  await a.run(a.withdraw());
  assert.equal((await anonymousPublication(request(a),true,read)).status,404);
  assert.equal((await anonymousPublication(request(b),true,read)).status,200);
});
