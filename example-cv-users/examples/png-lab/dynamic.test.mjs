import test from 'node:test';
import assert from 'node:assert/strict';
import {privateSite} from './permission.mjs';
import {projectSlots} from './publication.mjs';
const blob=new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')],{type:'image/png'});
test('dynamic catalog preserves stable project IDs through reorder, detach and history',async()=>{
 const ids=Array.from({length:8},()=>crypto.randomUUID()),slots=projectSlots(ids);
 let w=privateSite(null,ids);
 for(const slot of slots){
  const assetId=await w.upload(slot,blob,b=>assert.ok(b.size));w.save({slot,assetId,requestId:crypto.randomUUID(),expectedRevision:w.revision});
 }
 const saved=w.snapshot();
 w.authorize(slots[4],w.draft[slots[4]]);w.authorize(slots[7],w.draft[slots[7]]);w.publish(w.revision);
 const live=w.visitor;
 w=privateSite(w.snapshot(),[...ids].reverse());assert.deepEqual(w.visitor,live);
 w=privateSite(w.snapshot(),ids.filter((_,i)=>i!==3));assert.ok(!w.visitor[slots[4]]);
 assert.equal(w.visitor[slots[7]],live[slots[7]]);
 assert.throws(()=>w.authorize(slots[4],w.draft[slots[4]]));
 assert.throws(()=>projectSlots([ids[0],ids[0]]));assert.throws(()=>projectSlots(['bad']));
 const fourth=privateSite(saved,ids);assert.deepEqual(fourth.visitor,{});
});
