// Disposable PG17, GoTrue, PostgREST and normal local application build only.
import {fixture} from '../recruitment/fixture.mjs';
import {setup} from '../recruitment/worker.mjs';
import {checkImage} from './check-image.mjs';
import {sampleCompany} from './sample.mjs';
import {fixturePng} from '../fixtures/private-assets.mjs';
import {randomUUID as id} from 'node:crypto';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

test('real Worker with separate address store, owner release and staff eligibility',{timeout:110000},async t=>{
 const f=await fixture(t);
 await f.open();
 const r=await f.account('r');
 await f.sql(`INSERT INTO cv_recruit.staff VALUES('${r.id}','review',now()+interval '1 hour')`);
 const plans=[];
 for(const tag of ['perch-demo','garden-demo']){
   const {org}=await f.change(tag,'createOrg',{name:'Synthetic '+tag});
   await f.change(tag,'submitOrg',{org,revision:1});
   await f.change('r','approve',{org,revision:2,human:true});
   plans.push({org,slug:tag,epoch:1,validUntil:Date.now()+3600000});
 }
 const dir=mkdtempSync(join(tmpdir(),'company-isolated-'));
 t.after(()=>rmSync(dir,{recursive:true}));
 const plan=plans[0],origin='https://website.example.invalid';
 const gate={...plan,issuedAt:Date.now(),active:true,confirmed:true,
  jobs:[{org:plan.org,public:true,approved:true,active:true,title:{en:'Garden planner',zh:'景观助理'},
   url:'https://careers.example.invalid/garden',validUntil:Date.now()+600000}]};
 const editor=await f.account('studio-editor')
 plan.editors=[editor.id]
 await f.sql(`INSERT INTO cv_recruit.members(org,account,access)VALUES('${plan.org}','${editor.id}','viewer')`)
 const options={fixture:f,plans,dir,gates:[gate]};
 const worker=await setup(t,undefined,undefined,undefined,false,undefined,undefined,undefined,options);
 const user=await worker.session(plan.slug,false);
 const outsider=await worker.session(plans[1].slug,false);
 const api='/api/recruitment';
 assert.equal((await (await user.visit(api,{op:'modules'})).json()).companySite,true);
 const [entry]=await (await user.visit(api,{op:'organizations',page:0})).json();
 assert.equal(entry.companySite,true);assert.equal(entry.companyPublish,true);
 const visit=(cmd,me=user)=>me.visit(api,{op:'companySite',org:plan.org,action:'load',...cmd},'POST',{'X-Company-Site':'v1'});
 assert.equal((await visit({},outsider)).status,403);
 assert.equal((await visit({org:plans[1].org})).status,403);
 let expected=0;
 const operate=async(action,extra={})=>{
   const res=await visit({action,request:id(),expected,...extra});
   assert.equal(res.status,200,action+' '+res.status);
   const data=await res.json();expected=data.version;return data;
 };
 const load=await operate('load');
 assert.equal(load.assets.length,0);
 const draft=sampleCompany(),slot=draft.items[0].id;
 const uploaded=await operate('upload',{image:fixturePng.toString('base64'),name:'branch.png'});
 const asset=uploaded.assets[0].id;draft.items[0].image=asset;
 await operate('save',{draft});
 assert.equal((await visit({expected:0,action:'save',request:id(),draft})).status,409);
 await operate('grant',{slot,asset,confirm:true});await operate('review');
 const released=await operate('publish',{confirm:true});
 assert.ok(released.published.id)
 const writer=await worker.session('studio-editor',false)
 assert.equal((await writer.visit(api,{op:'browse',org:plan.org,page:0})).status,403)
 assert.equal((await writer.visit(api,{op:'jobs',org:plan.org})).status,403)
 const own=await(await visit({},writer)).json()
 assert.equal(own.allowed,true);assert.equal(own.publishable,false)
 assert.equal((await visit({action:'release',expected,confirm:true,label:plan.slug,request:id()},writer)).status,403)

 const read=path=>worker.mf.dispatchFetch(origin+path);
 const link='/company/'+plan.slug;
 const res=await read(link);assert.equal(res.status,200);
 const html=await res.text();assert.match(html,/栖木/);assert.doesNotMatch(html,/studio@example/);
 const src=html.match(/<img src="([^"]+)"/)[1];
 const checkHead=async status=>{
   const r=await worker.mf.dispatchFetch(origin+src,{method:'HEAD'});
   assert.equal(r.status,status);
   assert.equal((await r.arrayBuffer()).byteLength,0);
   for(const name of ['cache-control','cdn-cache-control','cloudflare-cdn-cache-control'])
     assert.match(r.headers.get(name),/no-store/);
 }
 await checkHead(200);
 const photo=await read(src);assert.equal(photo.status,200);
 // Consume the visitor body before dispatching another in-process fetch.
 await checkImage(photo,fixturePng);
 const owned=await visit({action:'asset',id:asset});
 assert.equal(owned.status,200);assert.deepEqual(Buffer.from((await owned.json()).image,'base64'),fixturePng);
 const career=await read(link+'/careers?lang=en')
 assert.equal(career.status,200);assert.match(await career.text(),/Garden planner/)
 assert.equal((await visit({action:'release',expected,confirm:true,label:'different-name',request:id()})).status,403)
 assert.equal((await read(src)).status,200)
 const closed=await operate('release',{confirm:true,label:plan.slug})
 assert.equal(closed.address.state,'recovering');assert.equal(closed.address.days,30)
 assert.equal((await read(src)).status,404)
 await checkHead(404)
 assert.equal((await read(link)).status,404)
 assert.equal((await operate('load')).address.days,30)
 const restored=await operate('cancel',{confirm:true,label:plan.slug})
 assert.equal(restored.address.state,'held')
 assert.deepEqual(restored.grants,{})
 assert.equal(restored.published,null)
 assert.equal(restored.draft.zh.name,draft.zh.name)
 assert.equal((await read(link)).status,404)
 await operate('review');await operate('publish',{confirm:true})
 assert.equal((await read(link)).status,200)
 assert.equal((await read(src)).status,404)
 await checkHead(404)
 await operate('withdraw',{confirm:true})
 assert.equal((await read(link)).status,404)
})
