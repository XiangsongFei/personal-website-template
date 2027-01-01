import {checkHandoff} from './split-readers.mjs'
// Local Workers and disposable PG 17.12 only. Never grant a real company role.
import test from 'node:test';
import {fixturePng} from '../fixtures/private-assets.mjs';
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
import {sampleCompany} from './sample.mjs';
import {virtualPath,virtualSlug} from '../../lib/company/virtual.mjs';

test('text-only exhibition pins the current grant, stops on withdrawal and does not reopen the editor', {timeout:160000},async t=>{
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
 await checkHandoff(dir,plan,lease,pin)
 const wrong=await boot(lease,{...pin,publicationId:id()})
 assert.equal((await read(wrong)).status,404)
 await wrong.mf.dispose()
 const off=await boot(lease,'off')
 assert.equal((await read(off)).status,404)
 await off.mf.dispose()
 const display=await boot(lease,pin)
 const live=await read(display)
 assert.equal(live.status,200)
 assert.match(await live.text(),/虚构站点/)
 assert.equal((await display.mf.dispatchFetch('https://website.example.invalid'+virtualPath+'/careers')).status,404)
 // Pin the actual public bytes, not just the HTTP status. Private writes,
 // selections and revocation must not move the exhibit directory revision.
 const editor=await display.session('owner',false)
 const render=async(lang)=>{
  const response=await display.mf.dispatchFetch(pin.origin+virtualPath+'?lang='+lang)
  assert.equal(response.status,200)
  const text=await response.text()
  assert.doesNotMatch(text,/<img |<section id="(?:join|team|contact)"/)
  return text
 }
 const texts=[await render('zh'),await render('en')]
 const act=async(action,fields={})=>{
  const r=await site(editor,{action,request:id(),expected,...fields})
  assert.equal(r.status,200,action)
  const data=await r.json()
  expected=data.version
  assert.equal(data.textExhibit,true)
  assert.equal(data.ready,false)
  assert.equal(data.published.id,pin.publicationId)
  assert.equal(data.published.version,9)
  assert.deepEqual([await render('zh'),await render('en')],texts)
  return data
 }
 const {assets}=await act('upload',{image:fixturePng.toString('base64'),name:'private-logo.png'})
 const draft=structuredClone(doc.draft)
 draft.zh.name='仅限草稿'
 draft.en.name='Never publish this draft'
 draft.logo=assets[0].id
 await act('save',{draft})
 await act('grant',{slot:'logo',asset:draft.logo,confirm:true})
 await act('review')
 const blocked=await site(editor,{action:'publish',request:id(),expected,confirm:true})
 assert.equal(blocked.status,409)
 await act('revoke',{slot:'logo',asset:draft.logo,confirm:true})
 await act('restore',{target:7,confirm:true})
 await update(await display.session('judge',false),'stop')
 assert.equal((await read(display)).status,404)
 assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.orgs'),'0')
})
