import test from 'node:test';
import assert from 'node:assert/strict';
import site from '../scripts/s5/closed-site/worker.mjs';
test('pre-publication hostname never serves a profile or redirect',async()=>{
 for(const method of ['GET','HEAD','POST','OPTIONS']){
  for(const path of ['/','/zh','/en','/api/status','/?preview=true']){
   const res=await site.fetch(new Request('https://alice.sites.example-cv.com'+path,{method}));
   assert.equal(res.status,404);
   assert.equal(res.headers.get('Cache-Control'),'no-store');
   assert.equal(res.headers.get('Location'),null);
   assert.equal(await res.text(),'');
  }
 }
});
