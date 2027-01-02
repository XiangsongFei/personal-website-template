import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as id} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {trialOrg,roomName} from '../../lib/recruitment-review/trial.mjs';
import {virtualPlan,virtualLive,virtualSiteRoom,virtualAddressRoom,virtualPath,publisherAllowed} from '../../lib/company/virtual.mjs';
import {companyApi,configuration,createCompanyEngine,rights} from '../../lib/company/service.mjs';
import {addressStore} from '../../lib/company/address.mjs';
import {companyVisitor} from '../../lib/company/visitor.mjs';
import {sampleCompany} from './sample.mjs';

function lab(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec:(query,...args)=>({toArray:()=>db.prepare(query).all(...args)})},transactionSync(fn){
   db.exec('BEGIN');try{const result=fn();db.exec('COMMIT');return result;}catch(error){db.exec('ROLLBACK');throw error;}
 }};
 const now=Date.now(),owner=id(),org=trialOrg;
 const p={org,owner,mode:'simulated',until:now+720000,requests:5,hold:1,cap:60,
  simulatedReviewer:{id:id(),appointment:id(),expiresAt:now+600000}};
 const lease={mode:'virtual-site-v1',org,owner,receipt:id(),approval:id(),epoch:1,issuedAt:now,validUntil:now+100000,confirmed:true,slug:'fictional-studio'};
 const status={org,role:'owner',mode:'simulated',synthetic:true,certified:false,state:'test_only',stamp:'scope',version:2,
  receipt:{org,id:lease.receipt,at:now,mode:'simulated',certified:false,action:'grant',stamp:'scope',version:2,state:'test_only'}};
 const engine=createCompanyEngine(storage),directory=addressStore(storage);
 const origin='https://website.example.invalid';
 const env={ECV_REVIEW_MODE:'private-v1',ECV_REVIEW_ORGS:org,ECV_REVIEW_TRIAL:JSON.stringify(p),
  ECV_ENTERPRISE_PREVIEW:JSON.stringify({mode:'synthetic-owner-v1',owner,until:p.until}),
  ECV_VIRTUAL_PUBLISHER:JSON.stringify(lease),ECV_COMPANY_ORIGIN:origin,
  ECV_REVIEW_STATE:{getByName:key=>{
   assert.equal(key,roomName);return {run:(actor,stamp,cmd)=>{
    assert.equal(cmd.action,'status');assert.equal(actor,owner);return {status:200,body:status};
   }};
  }},
  ECV_COMPANY_STORE:{getByName:key=>{
   assert.equal(key,virtualSiteRoom(lease));
   return {run:(team,actor,cmd)=>engine.run(virtualPlan(env),actor,team,cmd,origin),
    visit:(org,epoch,pub,token,tier)=>engine.visit(virtualPlan(env),pub,token,tier)};
  }},
  ECV_COMPANY_ADDRESSES:{getByName:key=>{
   assert.equal(key,virtualAddressRoom(lease));
   return {directory:(ref,cmd)=>directory({...lease,active:true},cmd)};
  }}};
 const api=(action,expected=0,args={},actor=owner)=>companyApi(env,actor,{org,action,request:id(),expected,...args},()=>assert.fail('employment access'),status);
 const visit=(path=virtualPath)=>{const url=new URL(origin+path);return companyVisitor(new Request(url),url,env);};
 return {env,lease,p,owner,status,api,visit};
}

test('virtual withdrawal needs a durable stop receipt before removing the business pointer',async t=>{
 const {env,owner,api}=lab(t)
 await api('save',0,{draft:sampleCompany()})
 await api('review',1)
 assert.equal((await api('publish',2,{confirm:true})).status,200)
 const calls=[]
 env.ECV_EXHIBIT_STOP={async stop(org,actor){
  calls.push([org,actor])
  throw Error('offline')
 }}
 assert.equal((await api('withdraw',2,{confirm:true})).status,409)
 assert.equal(calls.length,0)
 assert.equal((await api('withdraw',3,{confirm:true})).status,503)
 assert.ok((await api('load')).body.published)
 env.ECV_EXHIBIT_STOP={async stop(org,actor){
  calls.push([org,actor])
  assert.ok((await api('load')).body.published)
  return {seq:3,state:'stopped',version:9}
 }}
 assert.equal((await api('withdraw',3,{confirm:true})).status,200)
 assert.deepEqual(calls,[[trialOrg,owner],[trialOrg,owner]])
 assert.equal((await api('load')).body.published,null)
})

test('one separately approved publisher, current simulated receipt only',async t=>{
 const {env,p,owner,status,lease,api}=lab(t);
 assert.equal(configuration(env).length,0);
 assert.ok(await virtualLive(env,virtualPlan(env)));
 for(const patch of [{mode:'provider'},{confirmed:false},{org:id()},{owner:id()},{approval:lease.receipt},{approval:p.simulatedReviewer.id},
   {issuedAt:0},{validUntil:Date.now()},{slug:'real'},{jobs:[]}])
  assert.equal(virtualPlan({...env,ECV_VIRTUAL_PUBLISHER:JSON.stringify({...lease,...patch})}),undefined);
 for(const patch of [{ECV_TRIAL_PROVIDER:'on'},{ECV_ENTERPRISE_PREVIEW:'{}'},{ECV_COMPANY_MODE:'editor-v1'},{ECV_VIRTUAL_PUBLISHER:undefined}])
  assert.equal(virtualPlan({...env,...patch}),undefined);
 assert.equal(rights(virtualPlan(env),owner,{org:p.org,role:'owner',state:'approved'}),null);
 assert.equal(publisherAllowed(virtualPlan(env),owner,{...status,certified:true}),false);
 for(const actor of [p.simulatedReviewer.id,id()])assert.equal((await api('load',0,{},actor)).status,403);
 env.ECV_VIRTUAL_PUBLISHER=JSON.stringify({...lease,receipt:id()});
 assert.equal((await api('load')).status,403);
});
test('fictional edition has a separate path, no contact, careers or trial after stop',async t=>{
 const {api,visit,status}=lab(t);
 assert.equal((await api('load')).status,200);
 assert.equal((await api('save',0,{draft:sampleCompany()})).status,200);
 assert.equal((await api('review',1)).status,200);
 assert.equal((await api('publish',2,{confirm:true,team:true})).status,403);
 assert.equal((await api('publish',2,{confirm:true,contact:true})).status,403);
 assert.equal((await api('publish',2,{confirm:true})).status,200);
 for(const path of ['/company/fictional-studio',virtualPath+'/careers','/company/virtual/other'])assert.equal((await visit(path)).status,404);
 for(const lang of ['zh','en']){
  const r=await visit(virtualPath+'?lang='+lang);
  assert.equal(r.status,200);
  const html=await r.text();
  assert.match(html,/虚构站点|Fictional demonstration/);
  assert.doesNotMatch(html,/studio@example|\/careers|id="join"/);
 }
 status.state='stopped';
 assert.equal((await visit()).status,404);assert.equal((await api('load')).status,403);
});

test('an invalid single-owner navigation appointment also closes the virtual publishing route', t=>{
 const {env}=lab(t)
 const pin=JSON.parse(env.ECV_ENTERPRISE_PREVIEW)
 env.ECV_ENTERPRISE_PREVIEW=JSON.stringify({...pin,otherOwner:id()})
 assert.equal(virtualPlan(env),undefined)
})
test('virtual only: operator expiry denies both derivatives on the separate demo route',async t=>{
 const {api,visit,env,lease}=lab(t);
 const {poster,checkImage}=await import('./check-image.mjs');
 const source=await poster(1280,800),preview=await poster(640,400);
 const result=await api('upload',0,{image:source.toString('base64'),name:'test.png'});
 assert.equal(result.status,200);
 const asset=result.body.assets[0].id;
 const draft=sampleCompany();draft.cover=asset;
 assert.notEqual((await api('save',1,{draft:{...draft,teamImage:asset}})).status,200);
 assert.equal((await api('save',1,{draft})).status,200);
 assert.equal((await api('grant',2,{asset,slot:'cover',confirm:true})).status,200);
 assert.equal((await api('review',3)).status,200);
 assert.equal((await api('publish',4,{confirm:true})).status,200);
 const page=await(await visit()).text();
 const [,detail,thumb]=page.match(/<a class="company-image" href="([^"]+)"[^>]*><img src="([^"]+)"/);
 assert.ok(detail.startsWith(virtualPath+'/media/'));
 await checkImage(await visit(thumb),source,640,400,preview);
 await checkImage(await visit(detail),source,1280,800);
 env.ECV_VIRTUAL_PUBLISHER=JSON.stringify({...lease,validUntil:Date.now()});
 for(const path of [detail,thumb,virtualPath])assert.equal((await visit(path)).status,404);
});
