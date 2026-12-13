import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,readFile,rm,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID as id} from 'node:crypto';
import {pair} from './fixture.mjs';
import {checkpointReader,retain} from '../../scripts/s5/pair/custody.mjs';
import {scopedQuery} from '../../scripts/s5/pair/visitor.mjs';
import {label} from '../../scripts/s5/pair/window.mjs';

async function fixture(t){
  const root=await mkdtemp(join(tmpdir(),'pair-record-'));
  t.after(()=>rm(root,{recursive:true}));
  const {scope,release,records}=pair();
  const {siteId}=release;
  release.snapshot.material.privateMarker='never persist this text';
  const signal=AbortSignal.timeout(5000);
  const site=scope.select(siteId);
  const publish=(revision,kind='publish')=>{
    const publishing=kind==='publish';
    const snapshotId=publishing?id():null;
    const requestId=id(),eventId=id(),next=revision+1;
    const command={requestId,action:kind,publicationRevision:revision,sourceVersionId:publishing?id():null};
    const receipt={site_id:siteId,requestId,changed:true,digest:label(id()),pointer:{snapshotId,revision:next}};
    const bodySHA256=label(JSON.stringify({event_id:eventId,site_id:siteId,publication_revision:next,
      event_type:publishing?'published':'unpublished'}));
    return {kind,call:{target:siteId,view_key:'receipt',command},reply:{state:'confirmed',receipt},
      invalidation:{eventId,observedRevision:next,bodySHA256},evidenceSHA256:label(id()),
      projection:publishing?{...release,snapshotId,publicationRevision:next}:null};
  };
  let tip=null;
  const save=async change=>{tip=await retain(root,scope,siteId,tip,change);return tip;};
  const read=checkpointReader(root,scope,async()=>({...tip,complete:true}));
  const visitor=projection=>scopedQuery(scope,async()=>[{release:projection}],read)('',[site.hostname],signal);
  return {root,scope,siteId,signal,publish,save,visitor,read,stop:{...records[0],enabled:false,kind:'suspend',evidenceSHA256:label(id())}};
}

test('durable receipts support fresh visitor reads and reject an older restored publication',async t=>{
  const f=await fixture(t);
  const v1=f.publish(0),v2=f.publish(1);
  await f.save(v1);
  await f.visitor(v1.projection);
  await f.save(v2);
  await assert.rejects(f.visitor(v1.projection),/PILOT_SCOPE_UNAVAILABLE/);
  await f.visitor(v2.projection);
  const end=await f.save(f.publish(2,'withdraw'));
  await assert.rejects(f.visitor(v2.projection),{code:'PT404'});
  const files=await readdir(f.root);
  assert.equal(files.length,3);
  for(const name of files)assert.doesNotMatch(await readFile(join(f.root,name),'utf8'),/never persist this text/);
  await unlink(join(f.root,files.find(x=>x.endsWith('.'+end.sequence+'.json'))));
  await assert.rejects(f.visitor(v2.projection),{code:'ENOENT'});
});

test('single-use slots preserve suspension separately from the following withdrawal',async t=>{
  const f=await fixture(t);
  const first=f.publish(0);
  const start=await f.save(first);
  await f.save(f.stop);
  await assert.rejects(retain(f.root,f.scope,f.siteId,start,f.publish(1)),{code:'EEXIST'});
  await assert.rejects(f.visitor(first.projection),{code:'PT404'});
  await f.save(f.publish(1,'withdraw'));
  await assert.rejects(f.save(f.publish(2)),/PILOT_SCOPE_UNAVAILABLE/);
  assert.equal((await readdir(f.root)).length,3);
});

test('unknown receipts, bad invalidations and changing custody tips never authorize a read',async t=>{
  const f=await fixture(t);
  await assert.rejects(f.save({...f.publish(0),reply:{state:'unknown'}}));
  const bad=f.publish(0);
  bad.invalidation.bodySHA256=label('bad');
  await assert.rejects(f.save(bad));
  assert.deepEqual(await readdir(f.root),[]);
  const tip=await f.save(f.publish(0));
  let calls=0;
  const read=checkpointReader(f.root,f.scope,async()=>({...tip,complete:++calls===1}));
  await assert.rejects(read(tip,f.signal),/PILOT_SCOPE_UNAVAILABLE/);
  assert.equal(calls,2);
});

test('a changed receipt must move the snapshot, with its own invalidation and the right slot',async t=>{
  const f=await fixture(t);
  await assert.rejects(f.save(f.publish(0,'withdraw')));
  const first=f.publish(0);
  const wrong=structuredClone(first);
  wrong.projection.snapshot.material.files[0].kind='image';
  await assert.rejects(f.save(wrong));
  const late=structuredClone(first);
  late.invalidation.observedRevision=2;
  await assert.rejects(f.save(late));
  await f.save(first);
  const same=f.publish(1);
  same.reply.receipt.pointer.snapshotId=same.projection.snapshotId=first.projection.snapshotId;
  await assert.rejects(f.save(same));
  await f.save(f.publish(1,'withdraw'));
  await assert.rejects(f.save(f.publish(2,'withdraw')));
  assert.equal((await readdir(f.root)).length,2);
});
