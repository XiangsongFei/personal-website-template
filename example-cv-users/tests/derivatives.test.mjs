import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtempSync,rmSync}from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import sharp from 'sharp';
import {imagePolicy} from '../lib/assets/image-policy.node.mjs';
import {derivativeStore,visitor} from '../lib/assets/derivatives.node.mjs';
import {maxFiles,pngLimit,pdfLimit,parseCatalog,assetLimit} from '../lib/assets/contract.ts';
const digest=b=>createHash('sha256').update(b).digest('hex');
const req=url=>new Request('http://127.0.0.1'+url);
const img=async i=>sharp({create:{width:300,height:200,channels:3,background:{r:i*7,g:117,b:81}}}).png().toBuffer();
test('private file and catalog boundaries',async()=>{
 assert.equal(assetLimit('avatar'),65536);assert.equal(assetLimit('image'),pngLimit);
 assert.equal(assetLimit('pdf-en'),pdfLimit);assert.equal(pdfLimit,5*1024*1024);assert.equal(maxFiles,64);
 const bytes=await img(1);
 const file=()=>({name:'x.png',kind:'image',sha256:digest(bytes),state:'ready',id:randomUUID(),size:pngLimit});
 const c={siteId:randomUUID(),files:Array.from({length:maxFiles},file),revision:1,projectIds:Array.from({length:128},randomUUID),references:{},capabilities:{png:true,pdf:true}};
 assert.ok(parseCatalog(c));assert.equal(parseCatalog({...c,files:[...c.files,file()]}),undefined);
 assert.equal(parseCatalog({...c,files:[{...file(),size:pngLimit+1}]}),undefined);
 assert.equal(parseCatalog({...c,projectIds:[...c.projectIds,randomUUID()]}),undefined);
});
test('sixteen projects and avatar, restart, concurrent changes, withdrawal, replacement and restore',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'p476-')),path=join(dir,'variants.db'),db=join(dir,'permissions.db');
 let p=imagePolicy(db),store=derivativeStore(path),version=0,rev=0;
 const second=imagePolicy(db);
 t.after(()=>{p.close();second.close();store.close();rmSync(dir,{recursive:true});});
 const site=randomUUID(),slots=['avatar',...Array.from({length:16},()=> 'project:'+randomUUID())];
 const refs={},originals={};const pub=async()=>version;
 const view=()=>visitor(p,store,site,pub);
 const op=(slot,decision,host=p)=>host.apply('owner-choice',{site,slot,current:refs[slot],revision:++rev,decision});
 const prepare=()=>{const key=randomUUID();p.apply('prepare',{site,requestId:key,version,refs});return key};
 const submit=(key,v)=>p.apply('commit',{site,action:'publish',receipt:{site_id:site,requestId:key,changed:true,pointer:{revision:v}},refs});
 const publish=()=>submit(prepare(),++version);
 for(const [i,k]of slots.entries()){
  const asset=refs[k]=randomUUID();const buf=originals[k]=await img(i);
  await store.prepare(site,asset,buf,digest(buf));assert.equal(op(k,null).granted,undefined);
 }
 publish();assert.deepEqual(await view().links(),{});
 for(const slot of slots)op(slot,true);
 assert.deepEqual(await view().links(),{});
 const key=prepare(),race=prepare();submit(key,++version);const links=await view().links();submit(race,version);submit(key,version);
 assert.deepEqual(await view().links(),links);
 assert.equal(Object.keys(links).length,17);p.close();store.close();p=imagePolicy(db);store=derivativeStore(path);
 for(const slot of [...slots].reverse()){
  assert.ok(!links[slot].includes(refs[slot]));
  const r=await view().serve(req(links[slot]));assert.equal(r.status,200);
  const body=Buffer.from(await r.arrayBuffer());assert.notDeepEqual(body,originals[slot]);
  assert.equal((await sharp(body).metadata()).width,192);assert.match(r.headers.get('cdn-cache-control'),/no-store/);
 }
 const read=()=>view().serve(req(links.avatar));
 const other=visitor(p,store,randomUUID(),pub);assert.equal((await other.serve(req(links.avatar))).status,404);
 const cached=await read();assert.equal(cached.status,200);
 op('avatar',false,second);
 for(const response of await Promise.all([read(),read()])){assert.equal(response.status,404);assert.match(response.headers.get('cache-control'),/no-store/);}
 const k=slots[10],prev=refs[k],buf=await img(20);
 await assert.rejects(store.prepare(site,prev,buf,digest(buf)),/IMMUTABLE/);
 await assert.rejects(store.prepare(site,randomUUID(),buf,'bad'),/VERSION/);
 refs[k]=randomUUID();await store.prepare(site,refs[k],buf,digest(buf));
 assert.equal(op(k,null).granted,undefined);assert.equal((await view().serve(req(links[k]))).status,200);
 const removed=slots[5];delete refs[removed];const newSlot='project:'+randomUUID();refs[newSlot]=prev;
 publish();assert.equal((await view().serve(req(links[k]))).status,404);
 assert.equal((await view().links())[newSlot],undefined);assert.equal((await view().links())[removed],undefined);
 const pending=prepare();p.apply('restore',{site});submit(pending,++version);assert.deepEqual(await view().links(),{});
 op(k,true);publish();assert.ok((await view().links())[k]);
 p.apply('commit',{site,action:'withdraw',receipt:{site_id:site,requestId:randomUUID(),changed:true,pointer:{revision:++version}}});
 assert.deepEqual(await view().links(),{});publish();assert.deepEqual(await view().links(),{});
});
