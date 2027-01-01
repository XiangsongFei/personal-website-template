// Local Workers and disposable PG 17.12 only. Never grant a real company role.
import test from 'node:test';
import {cpSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path'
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
import {sampleCompany} from '../company/sample.mjs';
import {virtualPath,virtualSlug} from '../../lib/company/virtual.mjs';

test('synthesize v9 and withdraw in a fresh local directory', {timeout:160000},async t=>{
 const f=await fixture(t);await f.open();
 const owner=await f.account('owner'),reviewer=await f.account('judge');
 const plan={org,owner:owner.id,mode:'simulated',until:Date.now()+3600000,cap:120,requests:12,hold:10,
  simulatedReviewer:{id:reviewer.id,appointment:id(),expiresAt:Date.now()+600000}};
 await f.sql("SET ecv.sim_reviewer='simulation-review-v1-up';\n"+reviewerSQL('original','up'));
 const dir=mkdtempSync(join(tmpdir(),'virtual-publisher-'));
 const boot=(virtual,exhibit)=>setup(t,undefined,undefined,undefined,false,undefined,undefined,{fixture:f,dir,plan,virtual,exhibit,sameSchema:true});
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
 let expected=0;
 for(let i=1;i<=6;i++){
  const r=await site(author,{action:'save',draft:sampleCompany(),expected,request:id()})
  assert.equal(r.status,200)
  assert.equal((await r.json()).version,i)
  expected=i
 }
 for(const [action,fields]of [['save',{draft:sampleCompany()}],['review',{}],['publish',{confirm:true}]]){
  const r=await site(author,{action,expected,request:id(),...fields});
  assert.equal(r.status,200,action);expected=(await r.json()).version;
 }
 const read=w=>w.mf.dispatchFetch('https://website.example.invalid'+virtualPath);
 const html=await read(app);
 assert.equal(html.status,200);assert.match(await html.text(),/虚构站点/);
 const doc=await (await site(author)).json()
 assert.equal(doc.published.version,9)
 const pin={mode:'fictional-text-v1',confirmed:true,origin:'https://website.example.invalid',epoch:lease.epoch,
   approval:lease.approval,receipt:lease.receipt,publicationId:doc.published.id,version:doc.published.version,
   issuedAt:Date.now(),expiresAt:Date.now()+86400000*3600}
 await app.mf.dispose()

 const root=resolve(process.env.EXHIBIT_LAB,'sealed/expiry')
 mkdirSync(root,{recursive:true,mode:0o700})
 writeFileSync(join(root,'ids.json'),JSON.stringify({plan,lease,pin}),{flag:'wx',mode:0o600})
 cpSync(dir,join(root,'live'),{recursive:true})
 const display=await boot(lease,pin)
 const actor=await display.session('owner',false)
 const r=await site(actor,{action:'withdraw',expected:9,confirm:true,request:id()})
 assert.equal(r.status,200)
 assert.equal((await read(display)).status,404)
 await display.mf.dispose()
 cpSync(dir,join(root,'withdrawn'),{recursive:true})
})
