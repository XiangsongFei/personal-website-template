import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {photoLimitBytes,parseCatalog,assetLimit} from '../lib/assets/contract.ts';
import {inspectPhoto} from '../lib/assets/photo-intake.node.mjs';
test('a versioned catalog is required for larger photos',()=>{
 for(const [kind,max] of [['avatar',262144],['image',819200]]){
  const item={kind,name:'photo.png',id:randomUUID(),size:max,state:'ready',sha256:'a'.repeat(64)};
  const c={files:[item],references:{},capabilities:{png:true,pdf:false},siteId:randomUUID(),revision:0,projectIds:[]};
  assert.equal(assetLimit(kind),65536);
  assert.equal(parseCatalog(c),undefined);
  c.capabilities.photoProfile='png-v2';
  assert.equal(parseCatalog(c).files[0].size,max);
  assert.equal(photoLimitBytes(kind,'png-v2'),max);
  item.size++;assert.equal(parseCatalog(c),undefined);
  item.size=65536;delete c.capabilities.photoProfile;
  assert.ok(parseCatalog(c));
  c.capabilities.photoProfile='unexpected';assert.equal(parseCatalog(c),undefined);
 }
});
test('server rejects malformed, oversized, unsupported and cancelled streams',async()=>{
 const x=new AbortController(), run=(bytes,profile='png-v2')=>inspectPhoto(new Blob([bytes]).stream(),'avatar',profile,x.signal);
 await assert.rejects(run(new Uint8Array(262145)),/PHOTO_SIZE/);
 await assert.rejects(run(new Uint8Array(75000)),/PHOTO_CONTENT/);
 await assert.rejects(run(new Uint8Array(10),'unknown'),/PHOTO_PROFILE/);
 const slow=inspectPhoto(new ReadableStream({start(c){c.enqueue(new Uint8Array(10));}}),'image','png-v2',x.signal);
 x.abort();await assert.rejects(slow,{name:'AbortError'});
});
