import test from 'node:test';
import assert from 'node:assert/strict';
import {privateSite} from './permission.mjs';
import {project} from './publication.mjs';
const png=new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')],{type:'image/png'});
for(const slot of [project,'avatar'])test(slot+' private, approve, publish, revoke and restore',async()=>{
 let site=privateSite();
 const save=async()=>{
  const assetId=await site.upload(slot,png,async b=>assert.ok(b.size));
  site.save({requestId:crypto.randomUUID(),slot,assetId,expectedRevision:site.revision});return assetId;
 };
 const a=await save();site.publish(1);assert.deepEqual(site.visitor,{});
 site.authorize(slot,a);assert.deepEqual(site.visitor,{});
 const index=site.publish(1),epoch=site.epoch;
 assert.equal(site.resolve('website',slot,epoch),a);
 const b=await save();site=privateSite(site.snapshot());
 for(const surface of ['pdf','jobs','enterprise'])assert.equal(site.resolve(surface,slot,epoch),undefined);
 assert.equal(site.resolve('private',slot),b);assert.equal(site.visitor[slot],a);
 assert.ok(!site.current(slot));assert.throws(()=>site.authorize(slot,a));
 site.revoke(slot);assert.ok(!site.resolve('website',slot,epoch));assert.deepEqual(site.visitor,{});
 site.restore(index,2);assert.equal(site.draft[slot],a);site.publish(3);assert.deepEqual(site.visitor,{});
});
