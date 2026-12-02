import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {sha256} from '../lib/business/protocol.mjs';
import {exampleDraft} from '../lib/publication/model.ts';
import {createJ6PublicProjectionCache} from '../scripts/j6/public-cache-contract.mjs';
import {readJ6PublishedFile} from '../scripts/j6/public-file-contract.mjs';
import {openPublicationReceiver} from '../scripts/s411/outbox-receiver.mjs';

async function publication(label,revision=3,prior){
  const saved=exampleDraft(1);
  const siteId=prior?.siteId??randomUUID();
  const origin=prior?.origin??'https://'+label+'.example.invalid';
  saved.siteId=siteId;
  saved.introduction.siteId=siteId;
  saved.introduction.record.translations.en=label;
  for(const section of saved.sections)section.siteId=siteId;
  const id=randomUUID(), referenceId=randomUUID(), bytes=Buffer.from('synthetic '+label);
  const file={siteId,referenceId,slot:'avatar',assetId:randomUUID(),version:randomUUID(),
    sha256:await sha256(bytes),size:bytes.length};
  const address={origin,siteId,pointer:{snapshotId:id,revision},
    snapshot:{id,siteId,saved,publicFiles:[file]}};
  return {address,locator:{origin,snapshotId:id,publicationRevision:revision,referenceId},file,bytes};
}

function event(address,publication_revision,event_type){
  return {event_id:randomUUID(),site_id:address.siteId,publication_revision,event_type};
}

test('J6 rejects an in-flight stale cache fill after invalidation and preserves other sites',async()=>{
  const alice=await publication('alice'),bob=await publication('bob');
  const refreshed=await publication('alice-refresh',5,alice.address);
  const readStarted=Promise.withResolvers(),release=Promise.withResolvers();
  let aliceAnswer=release.promise;
  const cache=createJ6PublicProjectionCache(async origin=>{
    if(origin===bob.address.origin)return bob.address;
    readStarted.resolve();
    return aliceAnswer;
  });
  const bobBefore=await cache.read(bob.address.origin);
  assert.equal(bobBefore.body.introduction.en,'bob');
  const pending=cache.read(alice.address.origin);
  await readStarted.promise;
  const withdrawal=event(alice.address,4,'unpublished');
  assert.deepEqual(cache.invalidate(withdrawal),{evicted:false});
  release.resolve(alice.address);
  assert.equal(await pending,null);
  assert.deepEqual(await cache.read(bob.address.origin),bobBefore);
  assert.deepEqual(cache.invalidate(event(alice.address,2,'published')),{evicted:false});
  assert.equal(await cache.read(alice.address.origin),null);

  aliceAnswer=Promise.resolve(refreshed.address);
  const next=await cache.read(refreshed.address.origin);
  assert.equal(next.body.introduction.en,'alice-refresh');
  assert.deepEqual(cache.invalidate(withdrawal),{evicted:false});
  assert.deepEqual(await cache.read(refreshed.address.origin),next);
  assert.equal(await cache.read('https://wrong.example.invalid'),null);
  assert.throws(()=>cache.invalidate({...withdrawal,site_id:'unbound'}),{status:400});
});

test('J6 mTLS withdrawal evicts the old projection after reply loss, with live denial before delivery',async()=>{
  const alice=await publication('alice'),bob=await publication('bob');
  const live=new Map([[alice.address.origin,alice.address],[bob.address.origin,bob.address]]);
  const readCurrentVerifiedAddress=async origin=>live.get(origin);
  const cache=createJ6PublicProjectionCache(readCurrentVerifiedAddress);
  let byteReads=0;
  const native=new Map([[alice.file.version,alice.bytes],[bob.file.version,bob.bytes]]);
  const readFileAt=locator=>readJ6PublishedFile(locator,{readCurrentVerifiedAddress,async readPinnedVersion(ref){
    byteReads++;
    return native.get(ref.version);
  }});
  const root=await mkdtemp(join(await realpath(tmpdir()),'ecv-j6-cache-'));
  const invalidations=[];
  let receiver,dispatches=0;
  try{
    const first=await cache.read(alice.address.origin);
    assert.equal(first.body.introduction.en,'alice');
    assert.equal(first.cacheControl,'no-store');
    first.body.introduction.en='mutated caller copy';
    assert.equal((await cache.read(alice.address.origin)).body.introduction.en,'alice');
    const bobBefore=await cache.read(bob.address.origin);
    assert.equal(bobBefore.body.introduction.en,'bob');
    assert.deepEqual(Buffer.from((await readFileAt(alice.locator)).bytes),alice.bytes);

    const withdrawal=event(alice.address,4,'unpublished');
    const stale=event(alice.address,3,'published');
    live.set(alice.address.origin,{origin:alice.address.origin,siteId:alice.address.siteId,
      pointer:{snapshotId:null,revision:4},snapshot:null});
    assert.equal(await cache.read(alice.address.origin),null);
    assert.equal(await readFileAt(alice.locator),null);
    assert.equal(byteReads,1);

    receiver=await openPublicationReceiver({root,journal:root,take:()=>{dispatches++;},
      onInvalidation:entry=>invalidations.push({id:entry.event_id,...cache.invalidate(entry)})});
    receiver.admit(withdrawal,{loseReply:true});
    receiver.admit(stale);
    await assert.rejects(receiver.send(withdrawal.event_id));
    const receipt=JSON.parse(await readFile(join(root,'outbox-'+withdrawal.event_id+'.json'),'utf8'));
    assert.equal(receipt.mutualTLS,true);
    assert.equal(receipt.replyInterrupted,true);
    assert.equal(receipt.bodySHA256,await sha256(Buffer.from(JSON.stringify(withdrawal))));
    assert.deepEqual(invalidations,[{id:withdrawal.event_id,evicted:true}]);
    assert.throws(()=>receiver.send(withdrawal.event_id),/NOT_UNIQUELY_ADMITTED/);
    assert.deepEqual(cache.invalidate(withdrawal),{evicted:false});

    const updated=await publication('new-alice',5,alice.address);
    live.set(alice.address.origin,updated.address);
    native.set(updated.file.version,updated.bytes);
    const updatedText=await cache.read(alice.address.origin);
    assert.equal(updatedText.body.introduction.en,'new-alice');
    assert.equal(await readFileAt(alice.locator),null);
    assert.deepEqual(Buffer.from((await readFileAt(updated.locator)).bytes),updated.bytes);

    const acknowledged=await receiver.send(stale.event_id);
    assert.equal(acknowledged.accepted,true);
    assert.equal(acknowledged.bodySHA256,await sha256(Buffer.from(JSON.stringify(stale))));
    assert.deepEqual(invalidations,[{id:withdrawal.event_id,evicted:true},{id:stale.event_id,evicted:false}]);
    assert.deepEqual(await cache.read(alice.address.origin),updatedText);
    assert.deepEqual(await cache.read(bob.address.origin),bobBefore);
    assert.deepEqual(Buffer.from((await readFileAt(bob.locator)).bytes),bob.bytes);
    assert.equal(dispatches,2);
    assert.equal(byteReads,3);
  }finally{
    try{await receiver?.close();}
    finally{await rm(root,{recursive:true});}
  }
});
