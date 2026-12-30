import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {fixturePng} from './fixtures/private-assets.mjs';
import {portfolioVariants} from '../lib/assets/portfolio-variants.node.mjs';
import {portfolio} from '../lib/assets/visitor-portfolio.node.mjs';
import {imagePolicy} from '../lib/assets/image-policy.node.mjs';
import {derivativeStore} from '../lib/assets/derivatives.node.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
test('public copies require active versions and are independently revoked on both instances',async t=>{
 const folder=mkdtempSync(join(tmpdir(),'ecv-variants-'));
 const site=randomUUID(),asset=randomUUID(),origin='https://portfolio.invalid',id=randomUUID(),slot='project:'+id;
 const storage=derivativeStore(':memory:'),p=imagePolicy(join(folder,'live')),q=imagePolicy(join(folder,'live'));
 t.after(()=>{p.close();q.close();storage.close();rmSync(folder,{recursive:true});});
 const gate={site,origin,ready:true,generation:3,approved:true,reconciled:true,cacheCleared:true};
 const doc={site,origin,published:true,approved:true,revision:1,name:'Demo',projects:[{id,title:'One'}],imageSlots:['avatar',slot]};
 let reads=0;
 const variants=portfolioVariants(async()=>{
  reads++;return {site,asset,kind:'image',sha256:createHash('sha256').update(fixturePng).digest('hex'),
   size:fixturePng.length,objectVersion:randomUUID(),nativeVersion:randomUUID(),stream:new Blob([fixturePng]).stream()};
 });
 const make=policy=>portfolio({site,origin,policy,store:storage,publication:async()=>doc,control:async()=>gate,generation:3,variants});
 const a=make(p),b=make(q);
 const read=(client,path='/')=>client.fetch(new Request(origin+path));
 const tiles=async c=>[...(await(await read(c)).text()).matchAll(/(?:src|href)="(\/images\/.+?\.webp)"/g)].map(m=>m[1]);
 const requestId=randomUUID(),refs={[slot]:asset};
 p.apply('owner-choice',{site,revision:1,current:asset,decision:true,slot});
 assert.deepEqual(await tiles(a),[]);assert.equal(reads,0);
 p.apply('prepare',{site,version:1,requestId,refs});
 p.apply('commit',{site,refs,action:'publish',receipt:{requestId,site_id:site,pointer:{revision:++doc.revision},changed:true}});
 const paths=await tiles(b);assert.equal(paths.length,2);
 assert.ok(paths.some(k=>k.endsWith('.detail.webp'))&&paths.some(k=>k.endsWith('.thumb.webp')));
 for(const path of paths){
  const res=await read(a,path);assert.equal(res.status,200);assert.equal(res.headers.get('content-type'),'image/webp');
  assert.match(res.headers.get('cdn-cache-control'),/no-store/);
  assert.notDeepEqual(Buffer.from(await res.arrayBuffer()),fixturePng);
 }
 p.apply('owner-choice',{site,revision:2,current:asset,decision:false,slot});
 for(const path of paths)for(const c of [a,b,make(p)])assert.equal((await read(c,path)).status,404);
 assert.equal(reads,2);
});
