import {test} from 'node:test'
import assert from 'node:assert/strict'
import {gatedVisitor} from '../lib/assets/recovery-gate.node.mjs'
test('recovery isolation, interrupted enable, concurrent stale read and old instance',async()=>{
 let state={generation:1,ready:true},flip=false
 const source={links:async()=>({avatar:'active'}),serve:async()=>{
   if(flip)state={generation:2,ready:false}
   return new Response('synthetic')
 }}
 const lookup=async()=>state
 const a=gatedVisitor(source,1,lookup),b=gatedVisitor(source,1,lookup)
 assert.equal((await a.serve()).status,200)
 flip=true;const mid=await a.serve();assert.equal(mid.status,404);assert.equal(await mid.text(),'')
 assert.deepEqual(await b.links(),{})
 const next=gatedVisitor(source,2,lookup)
 assert.equal((await next.serve()).status,404)
 flip=false;state={generation:2,ready:true}
 assert.equal((await b.serve()).status,404)
 assert.equal((await next.serve()).status,200)
 state=null;assert.equal((await next.serve()).status,404)
})

import {randomUUID,createHash} from 'node:crypto';
import {mkdtempSync,rmSync}from 'node:fs';
import {tmpdir}from 'node:os';
import {join}from 'node:path';
import {isolatedPolicy}from '../lib/assets/recovered-store.node.mjs';
import {restoredVisitor,derivativeStore}from '../lib/assets/derivatives.node.mjs';
import {imagePolicy}from '../lib/assets/image-policy.node.mjs';
import {fixturePng}from './fixtures/private-assets.mjs';
test('old links fail closed across both instances during and after recovery',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'generation-'));
 const site=randomUUID(),asset=randomUUID(),refs={avatar:asset},requestId=randomUUID();
 const file=join(dir,'source.db');
 const source=imagePolicy(file),reader=imagePolicy(file),store=derivativeStore(join(dir,'media.db'));
 const clean=isolatedPolicy(join(dir,'fresh.db'),imagePolicy,site,1);
 t.after(()=>{source.close();reader.close();store.close();clean.close();rmSync(dir,{recursive:true});});
 await store.prepare(site,asset,fixturePng,createHash('sha256').update(fixturePng).digest('hex'));
 source.apply('owner-choice',{site,slot:'avatar',current:asset,revision:1,decision:true});
 source.apply('prepare',{site,requestId,refs,version:0});
 source.apply('commit',{site,action:'publish',refs,receipt:{changed:true,site_id:site,requestId,pointer:{revision:1}}});
 let status={site,ready:true,reconciled:true,cacheCleared:true,generation:1};
 const instance=(db,g)=>restoredVisitor(db,store,site,async()=>1,g,async()=>status);
 const a=instance(source,1),b=instance(reader,1);
 const url=(await a.links()).avatar, get=v=>v.serve(new Request('https://fiction.invalid'+url));
 assert.ok(url);assert.equal((await get(b)).status,200);
 status={...status,ready:false,generation:2};
 assert.deepEqual(await a.links(),{});assert.equal((await get(b)).status,404);
 const fresh=instance(clean,2);status={...status,ready:true,cacheCleared:false};
 assert.equal((await get(fresh)).status,404);
 status={...status,cacheCleared:true};
 for(const instance of [a,b,fresh]){
  const r=await get(instance);assert.equal(r.status,404);assert.equal(await r.text(),'');
  assert.equal(r.headers.get('cdn-cache-control'),'no-store');
 }
 assert.throws(()=>isolatedPolicy(file,imagePolicy,site,1),/EEXIST/);
});
