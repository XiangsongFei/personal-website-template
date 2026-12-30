import {test}from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync}from 'node:fs';
import {join}from 'node:path';
import {tmpdir}from 'node:os';
import {createHash,randomUUID}from 'node:crypto';
import {controlledSite}from '../lib/assets/visitor-site.node.mjs';
import {imagePolicy}from '../lib/assets/image-policy.node.mjs';
import {derivativeStore}from '../lib/assets/derivatives.node.mjs';
import {fixturePng}from './fixtures/private-assets.mjs';

test('single synthetic origin, independent grants and withdrawal across two stores',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'images-')),site=randomUUID(),origin='https://studio.example.invalid';
 const policy=imagePolicy(join(dir,'policy')),other=imagePolicy(join(dir,'policy'));
 const store=derivativeStore(join(dir,'variants')),replica=derivativeStore(join(dir,'variants'));
 t.after(()=>{policy.close();other.close();store.close();replica.close();rmSync(dir,{recursive:true});});
 const gate={site,origin,generation:2,ready:true,approved:true,reconciled:true,cacheCleared:true};
 const doc={site,origin,published:false,revision:0,approved:true};
 const config={origin,site,policy,store,generation:2,publication:async()=>doc,control:async()=>gate};
 const a=controlledSite(config),b=controlledSite({...config,policy:other,store:replica});
 const read=(client,path='/images/manifest')=>client.fetch(new Request(origin+path));
 const list=async client=>(await (await read(client)).json()).images;
 const keys=['avatar','project:'+randomUUID(),'project:'+randomUUID()];
 const refs=Object.fromEntries(keys.map(k=>[k,randomUUID()]));
 for(const asset of Object.values(refs))await store.prepare(site,asset,fixturePng,createHash('sha256').update(fixturePng).digest('hex'));
 const choice=(slot,decision)=>policy.apply('owner-choice',{site,slot,current:refs[slot],decision,revision:1});
 function publish(){
  const requestId=randomUUID();
  policy.apply('prepare',{site,refs,version:doc.revision,requestId});
  doc.published=true;doc.revision++;
  policy.apply('commit',{site,refs,action:'publish',receipt:{requestId,site_id:site,changed:true,pointer:{revision:doc.revision}}});
 }
 assert.equal((await read(a)).status,404);publish();
 keys.forEach(k=>choice(k,true));assert.deepEqual(await list(b),[]);
 publish();const urls=await list(a);assert.equal(urls.length,3);
 for(const url of urls){
  const r=await read(b,url);assert.equal(r.status,200);assert.equal(r.headers.get('cdn-cache-control'),'no-store');
  assert.notDeepEqual(Buffer.from(await r.arrayBuffer()),fixturePng);
 }
 choice('avatar',false);assert.equal((await list(b)).length,2);
 keys.slice(1).forEach(k=>choice(k,false));assert.deepEqual(await list(a),[]);
 for(const url of urls)for(const client of [a,b]){
  const gone=await read(client,url);assert.equal(gone.status,404);assert.equal(await gone.text(),'');
 }
 policy.apply('restore',{site});publish();assert.deepEqual(await list(b),[]);
 choice('avatar',true);publish();assert.equal((await list(a)).length,1);
 gate.generation++;assert.deepEqual(await list(b),[]);
 doc.approved=false;assert.equal((await read(a)).status,404);
});

test('publication order, sparse slots, reordering and removal are independent of grant order',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'order-')),site=randomUUID(),origin='https://studio.example.invalid';
 const policy=imagePolicy(join(dir,'policy')),store=derivativeStore(join(dir,'media'));
 t.after(()=>{policy.close();store.close();rmSync(dir,{recursive:true});});
 const gate={site,origin,generation:1,ready:true,approved:true,reconciled:true,cacheCleared:true};
 const doc={site,origin,published:true,revision:0,approved:true};
 const service=controlledSite({site,origin,generation:1,control:async()=>gate,publication:async()=>doc,policy,store});
 const keys=['avatar','project:'+randomUUID(),'project:'+randomUUID()];
 const refs=Object.fromEntries(keys.map(k=>[k,randomUUID()]));
 for(const slot of keys.slice().reverse()){
  await store.prepare(site,refs[slot],fixturePng,createHash('sha256').update(fixturePng).digest('hex'));
  policy.apply('owner-choice',{site,slot,current:refs[slot],revision:1,decision:true});
 }
 async function update(slots){
  const requestId=randomUUID();
  policy.apply('prepare',{site,refs,version:doc.revision,requestId});
  doc.revision++;doc.imageSlots=slots;
  policy.apply('commit',{site,refs,action:'publish',receipt:{requestId,site_id:site,changed:true,pointer:{revision:doc.revision}}});
  const result=await(await service.fetch(new Request(origin+'/images/manifest'))).json();
  const handles=policy.projected(site,doc.revision);
  assert.deepEqual(result.images,slots.filter(x=>handles[x]).map(x=>'/images/'+handles[x]+'.png'));
  assert.deepEqual(result.positions,slots.flatMap((x,i)=>handles[x]?[i]:[]));
  assert.ok(!JSON.stringify(result).includes('project:'));
 }
 await update(keys);await update([keys[0],keys[2],keys[1]]);
 policy.apply('owner-choice',{site,slot:keys[1],current:refs[keys[1]],revision:2,decision:false});
 await update(keys);
});
