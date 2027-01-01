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

test('signed organisation, separate company object, scoped editor, published images and withdrawal',{timeout:110000},async t=>{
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
 let publicationId=null;
 const plan=plans[0],origin='https://website.example.invalid';
 async function registry(req){
   assert.equal(req.url,'https://company.invalid/status');
   assert.equal(req.headers.has('cookie'),false);
   const row=await req.json();
   assert.deepEqual(row,{org:plan.org,epoch:plan.epoch,slug:plan.slug});
   return Response.json({...plan,publicationId,active:true,confirmed:true,jobs:[]});
 }
 const options={fixture:f,plans,dir,registry};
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
 publicationId=released.published.id;
 const read=path=>worker.mf.dispatchFetch(origin+path);
 const link='/company/'+plan.slug;
 const res=await read(link);assert.equal(res.status,200);
 const html=await res.text();assert.match(html,/栖木/);assert.doesNotMatch(html,/studio@example/);
 const src=html.match(/<img src="([^"]+)"/)[1];
 const photo=await read(src);assert.equal(photo.status,200);
 const owned=await visit({action:'asset',id:asset});
 assert.equal(owned.status,200);assert.deepEqual(Buffer.from((await owned.json()).image,'base64'),fixturePng);
 await checkImage(photo,fixturePng);
 await operate('revoke',{slot,asset,confirm:true});
 assert.equal((await read(src)).status,404);
 await operate('withdraw',{confirm:true});
 assert.equal((await read(link)).status,404);
 const other=await visit({org:plans[1].org},outsider);
 assert.equal((await other.json()).draft.zh.name,'');
 assert.equal((await operate('load')).draft.zh.name,draft.zh.name);
});
