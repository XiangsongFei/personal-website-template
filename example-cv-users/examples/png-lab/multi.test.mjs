import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync,crc32}from 'node:zlib';
import {privateSite}from './permission.mjs';
import {slots}from './publication.mjs';
function image(value){
 const u=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
 function chunk(name,b){const data=Buffer.concat([Buffer.from(name),b]);return Buffer.concat([u(b.length),data,u(crc32(data))]);}
 return new Blob([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',Buffer.concat([u(1),u(1),Buffer.from([8,2,0,0,0])])),chunk('IDAT',deflateSync(Buffer.from([0,10,value,50]))),chunk('IEND',Buffer.alloc(0))],{type:'image/png'});
}
test('distinct pictures survive replacement, revoke, detach and restore',async()=>{
 let site=privateSite();
 const set=async(slot,n)=>{
  const assetId=n===null?null:await site.upload(slot,image(n),async b=>assert.ok(b.size));
  site.save({requestId:crypto.randomUUID(),slot,assetId,expectedRevision:site.revision});return assetId;
 };
 const ids=[];
 for(const [i,slot] of slots.entries())ids.push(await set(slot,30*i));
 assert.equal(new Set(ids).size,4);
 const copies=await Promise.all(ids.map(async id=>Buffer.from(await site.image(id).arrayBuffer()).toString('base64')));
 assert.equal(new Set(copies).size,4);
 site.publish(site.revision);assert.deepEqual(site.visitor,{});
 for(const i of [1,3])site.authorize(slots[i],ids[i]);
 const index=site.publish(site.revision);
 const next=await set(slots[1],200);assert.equal(site.visitor[slots[1]],ids[1]);assert.equal(site.draft[slots[1]],next);
 site.revoke(slots[3]);assert.ok(!site.visitor[slots[3]]);assert.equal(site.visitor[slots[1]],ids[1]);
 await set(slots[2],null);site=privateSite(site.snapshot());
 assert.equal(site.draft[slots[2]],undefined);assert.equal(site.draft[slots[1]],next);
 site.restore(index,site.revision);site.publish(site.revision);assert.deepEqual(site.visitor,{});
});
