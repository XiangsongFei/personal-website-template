import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {portfolio,placements} from '../lib/assets/visitor-portfolio.node.mjs';
import {imagePolicy} from '../lib/assets/image-policy.node.mjs';
import {derivativeStore} from '../lib/assets/derivatives.node.mjs';
import {fixturePng} from './fixtures/private-assets.mjs';
test('no inferred order for missing, duplicate, malformed or stale positions',()=>{
 const path='/images/'+randomUUID()+'.png';
 for(const positions of [undefined,[1,1],[-1],[2],[null],[0.5]]){
  assert.equal(placements({revision:2,images:[path],positions},2,2).size,0);
 }
 assert.equal(placements({revision:1,images:[path],positions:[0]},2,2).size,0);
 assert.equal(placements({revision:2,images:['https://example.invalid/x'],positions:[0]},2,2).size,0);
});
test('distinct public revision, sparse placement, replacement, retirement and recovery',async t=>{
 const site=randomUUID(),origin='https://vista.example.invalid',policy=imagePolicy(':memory:'),store=derivativeStore(':memory:');
 t.after(()=>{policy.close();store.close();});
 const doc={site,origin,name:'Vista <Demo>',published:true,approved:true,revision:0,projects:['First','Second'].map(title=>({id:randomUUID(),title}))};
 const gate={site,origin,approved:true,generation:1,ready:true,reconciled:true,cacheCleared:true};
 const config={origin,site,policy,store,generation:1,publication:async()=>doc,control:async()=>gate};
 const service=portfolio(config),read=(path='/')=>service.fetch(new Request(origin+path));
 const refs={},slots=()=>['avatar',...doc.projects.map(p=>'project:'+p.id)];
 async function replace(slot){
  refs[slot]=randomUUID();await store.prepare(site,refs[slot],fixturePng,createHash('sha256').update(fixturePng).digest('hex'));
  policy.apply('reference',{site,slot,current:refs[slot],revision:doc.revision});
 }
 for(const k of slots())await replace(k);
 const choice=(slot,decision)=>policy.apply('owner-choice',{site,slot,current:refs[slot],revision:doc.revision,decision});
 const publish=()=>{
  const requestId=randomUUID();policy.apply('prepare',{site,refs,version:doc.revision,requestId});
  doc.revision++;doc.imageSlots=slots();
  policy.apply('commit',{site,action:'publish',refs,receipt:{site_id:site,requestId,changed:true,pointer:{revision:doc.revision}}});
 };
 const check=async count=>{
  const page=await read();assert.equal(page.status,200);assert.match(page.headers.get('cache-control'),/no-store/);
  const html=await page.text();assert.ok(html.includes('Vista &lt;Demo&gt;')&&!html.includes(site));
  const paths=Array.from(html.matchAll(/src="([^"]+)"/g),x=>x[1]);assert.equal(paths.length,count);
  for(const path of paths){const r=await read(path);assert.equal(r.status,200);assert.notDeepEqual(Buffer.from(await r.arrayBuffer()),fixturePng);}
  return {paths,html};
 };
 publish();await check(0);
 choice('avatar',true);await check(0);publish();await check(1);
 const [,a,b]=slots();choice(b,true);publish();await check(2);choice(a,true);publish();await check(3);
 doc.projects.reverse();doc.projects[0].title='Renamed';publish();const all=await check(3);
 choice(b,false);const some=await check(2);assert.match(some.html,/Renamed<\/h2><\/article><article><h2>First<\/h2><img/);
 assert.equal((await read(all.paths[1])).status,404);
 await replace(a);publish();await check(1);
 choice('avatar',false);await check(0);
 policy.apply('restore',{site});publish();await check(0);
 choice(a,true);publish();const again=await check(1);
 delete doc.imageSlots;await check(0);assert.equal((await read(again.paths[0])).status,404);
 publish();gate.generation++;await check(0);
 doc.approved=false;assert.equal((await read()).status,404);
});
