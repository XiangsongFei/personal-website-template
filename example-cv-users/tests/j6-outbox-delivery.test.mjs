import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {exampleDraft} from '../lib/publication/model.ts';
import {createJ6PublicProjectionCache} from '../scripts/j6/public-cache-contract.mjs';
import {openPublicationReceiver} from '../scripts/s411/outbox-receiver.mjs';

test('J6 local mTLS Outbox receipts retire generations without restoring stale public data', {
  skip:process.platform!=='darwin',timeout:20_000,
},async()=>{
  const root=mkdtempSync(join(realpathSync(tmpdir()),'j6-mtls-cache-'));
  const journal=join(root,'journal');
  mkdirSync(journal,{mode:0o700});
  const origin='https://alice.sites.example.test';
  const otherOrigin='https://bob.sites.example.test';
  const build=(origin,revision)=>{
    const saved=exampleDraft(revision);
    const siteId=randomUUID(),snapshotId=randomUUID();
    saved.siteId=siteId;
    saved.introduction.siteId=siteId;
    for(const section of saved.sections)section.siteId=siteId;
    return {origin,siteId,pointer:{snapshotId,revision},snapshot:{id:snapshotId,siteId,saved,hidden:[]}};
  };
  const current=build(origin,3);
  const bob=build(otherOrigin,1);
  const working=new Map([[origin,current],[otherOrigin,bob]]);
  const cache=createJ6PublicProjectionCache(async hostname=>working.get(hostname));
  let receiver,network=0;
  try{
    receiver=await openPublicationReceiver({root,journal,take(){network++;},
      onInvalidation:event=>cache.invalidate(event)});
    assert.ok(await cache.read(origin));
    assert.ok(await cache.read(otherOrigin));
    const stale={event_id:randomUUID(),site_id:current.siteId,publication_revision:2,event_type:'unpublished'};
    receiver.admit(stale);
    const accepted=await receiver.send(stale.event_id);
    assert.equal(accepted.accepted,true);
    const first=JSON.parse(readFileSync(join(journal,'outbox-'+stale.event_id+'.json'),'utf8'));
    assert.equal(first.mutualTLS,true);
    assert.equal(first.bodySHA256,accepted.bodySHA256);
    assert.ok(await cache.read(origin));
    assert.ok(await cache.read(otherOrigin));
    assert.throws(()=>receiver.send(stale.event_id),/UNIQUELY_ADMITTED/);
    working.delete(origin);
    const withdrawn={...stale,event_id:randomUUID(),publication_revision:4};
    receiver.admit(withdrawn,{loseReply:true});
    await assert.rejects(receiver.send(withdrawn.event_id));
    const evidence=JSON.parse(readFileSync(join(journal,'outbox-'+withdrawn.event_id+'.json'),'utf8'));
    assert.equal(evidence.replyInterrupted,true);
    assert.equal(evidence.mutualTLS,true);
    assert.equal(await cache.read(origin),null);
    // A stale in-flight projection still cannot restore a retired generation.
    working.set(origin,current);
    assert.equal(await cache.read(origin),null);
    assert.ok(await cache.read(otherOrigin));
    assert.equal(network,2);
  }finally{
    try{await receiver?.close();}
    finally{rmSync(root,{recursive:true,force:true});}
  }
});
