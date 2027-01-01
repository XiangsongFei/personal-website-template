// Local Workers and disposable PG 17.12 only. Never grant a real company role.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID as id} from 'node:crypto';
import {trialOrg as org} from '../../lib/recruitment-review/trial.mjs';
import {decide} from '../../scripts/trial/native.mjs';
import {reviewerSQL} from '../../scripts/trial/eligibility.mjs';
import {fixture} from '../recruitment/fixture.mjs';
import {setup} from '../recruitment/worker.mjs';
import {checkImage,poster} from './check-image.mjs';
import {sampleCompany} from './sample.mjs';
import {virtualPath,virtualSlug} from '../../lib/company/virtual.mjs';

test('simulated owner, reviewer and site remain separate across storage restarts', {timeout:160000},async t=>{
 const f=await fixture(t);await f.open();
 const owner=await f.account('owner'),reviewer=await f.account('judge');
 const plan={org,owner:owner.id,mode:'simulated',until:Date.now()+3600000,cap:120,requests:12,hold:10,
  simulatedReviewer:{id:reviewer.id,appointment:id(),expiresAt:Date.now()+600000}};
 await f.sql("SET ecv.sim_reviewer='simulation-review-v1-up';\n"+reviewerSQL('original','up'));
 const dir=mkdtempSync(join(tmpdir(),'virtual-publisher-'));
 const boot=virtual=>setup(t,undefined,undefined,undefined,false,undefined,undefined,{fixture:f,dir,plan,virtual,sameSchema:true});
 const endpoint='/api/recruitment';
 const api=me=>async cmd=>{
  const r=await me.visit(endpoint,cmd);
  assert.equal(r.status,200);
  return r.json();
 };
 const update=async (me,action)=>{
  const active=await decide(api(me),plan,'status');
  return decide(api(me),plan,action,action+'@'+active.version+'@'+active.stamp);
 };
 const first=await boot();
 const a=await first.session('owner',false),b=await first.session('judge',false);
 await update(a,'submit');
 const granted=await update(b,'grant');
 const site=(me,cmd={})=>me.visit(endpoint,{op:'companySite',org,action:'load',...cmd},'POST',{'X-Company-Site':'v1'});
 assert.equal((await site(a)).status,404);
 await first.mf.dispose();
 const lease={mode:'virtual-site-v1',approval:id(),confirmed:true,receipt:granted.receipt.id,org,
  owner:owner.id,issuedAt:Date.now(),validUntil:Date.now()+300000,slug:virtualSlug,epoch:1};
 const app=await boot(lease),author=await app.session('owner',false),judge=await app.session('judge',false);
 const modules=await api(author)({op:'modules'});
 assert.equal(modules.testRoom.certified,false);
 assert.equal(modules.testRoom.virtualPublisher,true);
 assert.equal((await site(judge)).status,403);
 for(const op of ['browse','inspect','propose','arm','newTask','organizations','approve','reviewQueue']){
  assert.equal((await author.visit(endpoint,{op,org})).status,403);
 }
 const source=await poster(1280,800),preview=await poster(640,400);
 const stored=await site(author,{action:'upload',request:id(),expected:0,image:source.toString('base64'),name:'case.png'});
 assert.equal(stored.status,200);
 const item=await stored.json();
 let expected=item.version;
 const asset=item.assets[0].id,draft=sampleCompany(),slot=draft.items[2].id;
 draft.items[2].image=asset;
 for(const [action,fields]of [['save',{draft}],['grant',{asset,slot,confirm:true}],['review',{}],['publish',{confirm:true}]]){
  const r=await site(author,{action,expected,request:id(),...fields});
  assert.equal(r.status,200,action);expected=(await r.json()).version;
 }
 const read=w=>w.mf.dispatchFetch('https://website.example.invalid'+virtualPath);
 const html=await read(app);
 assert.equal(html.status,200);
 const text=await html.text();
 assert.match(text,/虚构站点/);
 const [,detail,thumb]=text.match(/<a class="company-image" href="([^"]+)"[^>]*><img src="([^"]+)"/);
 const media=(worker,path)=>worker.mf.dispatchFetch('https://website.example.invalid'+path);
 const privateImage=await site(author,{action:'asset',id:asset});
 assert.equal(privateImage.status,200);assert.deepEqual(Buffer.from((await privateImage.json()).image,'base64'),source);
 await checkImage(await media(app,detail),source,1280,800);
 await checkImage(await media(app,thumb),source,640,400,preview);
 await app.mf.dispose();
 const rollback=await boot();
 assert.equal((await read(rollback)).status,404);
 assert.equal((await media(rollback,detail)).status,404);
 const recovered=await rollback.session('owner',false);
 assert.equal((await decide(api(recovered),plan,'status')).receipt.id,granted.receipt.id);
 assert.equal((await site(recovered)).status,404);
 await rollback.mf.dispose();
 const final=await boot(lease),last=await final.session('judge',false);
 assert.equal((await read(final)).status,200);
 await checkImage(await media(final,detail),source,1280,800);
 await update(last,'stop');
 assert.equal((await read(final)).status,404);
 for(const path of [detail,thumb])assert.equal((await media(final,path)).status,404);
 assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.orgs'),'0');
});
