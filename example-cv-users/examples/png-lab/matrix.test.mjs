import test from 'node:test';
import assert from 'node:assert/strict';
import {slots} from './publication.mjs';
import {privateSite} from './permission.mjs';
const blob=new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')],{type:'image/png'});
for(let mask=0;mask<2**slots.length;mask++)test('independent release '+mask,async()=>{
 let w=privateSite();const approved={};
 for(const [index,slot] of slots.entries()){
  const id=await w.upload(slot,blob,async b=>assert.ok(b.size));
  w.save({requestId:crypto.randomUUID(),expectedRevision:w.revision,assetId:id,slot});
  if(mask&(1<<index)){w.authorize(slot,id);approved[slot]=id;}
 }
 assert.deepEqual(w.visitor,{});w.publish(w.revision);assert.deepEqual(w.visitor,approved);
 const saved=w.snapshot();w=privateSite(saved);assert.deepEqual(w.visitor,approved);
 for(const slot of slots){
   const old=w.epoch;w.revoke(slot);delete approved[slot];
   assert.deepEqual(w.visitor,approved);assert.ok(!w.resolve('website',slot,old));
   w.publish(w.revision);assert.deepEqual(w.visitor,approved);
 }
 w.restore(1,w.revision);w.publish(w.revision);assert.deepEqual(w.visitor,{});
});
