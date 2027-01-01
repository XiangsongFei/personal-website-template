import assert from 'node:assert/strict';
import {randomUUID as id} from 'node:crypto';
import test from 'node:test';
import {canServe,lifecycle,releasePeriod,ordinaryLabel} from '../lib/publication/address-lifecycle.ts';

const now=Date.UTC(2026,11,1),org=id(),other=id(),publicationId=id();
const base={slug:'fictional-works',org,epoch:5,revision:11,state:'published',publicationId,until:null};
const gate={slug:base.slug,epoch:5,validUntil:now+5000,confirmed:true};
const act=(r,action,fields={},time=now)=>lifecycle(r,{action,org,slug:r.slug,epoch:r.epoch,expected:r.revision,...fields},time);
const checks={ordinary:true,disputed:false,protected:false,verified:false,priorRouteClosed:true,cacheCleared:true,mediaRevoked:true};

test('ordinary names retain all existing exclusions and namespace roots',()=>{
 for(const name of ['admin','api','hr','ops','auth','company','www','cms-admin','sites','root','xiangsongfei','xn--name','other.path'])assert.equal(ordinaryLabel(name),false);
 assert.ok(ordinaryLabel(base.slug));
});
test('withdrawal holds the name, cancellation never republishes, restored generations fail closed',()=>{
 assert.ok(canServe(base,org,publicationId,now,gate));
 for(const old of [null,{...gate,epoch:4},{...gate,confirmed:false},{...gate,validUntil:now}])assert.equal(canServe(base,org,publicationId,now,old),false);
 const held=act(base,'withdraw');
 assert.equal(held.org,org);assert.equal(held.publicationId,null);
 assert.throws(()=>act(held,'release'),/DENIED/);
 const pending=act(held,'release',{accept:true});
 assert.equal(pending.until,now+releasePeriod);
 assert.throws(()=>act(pending,'hold',{org:other}),/OWNER/);
 assert.throws(()=>act(pending,'cancel',{expected:base.revision}),/STALE/);
 const restored=act(pending,'cancel',{},pending.until-1);
 assert.equal(restored.state,'held');assert.equal(restored.publicationId,null);
 assert.equal(canServe(base,org,publicationId,now,{...gate,epoch:restored.epoch}),false);
 assert.equal(act(restored,'publish',{accept:true,publicationId:id()}).state,'published');
});
test('exact expiry requires fresh review and refuses inherited state',()=>{
 const pending=act({...base,oldData:'not transferred'},'release',{accept:true});
 const expired=pending.until;
 assert.throws(()=>act(pending,'cancel',{},expired),/DENIED/);
 assert.throws(()=>act(pending,'review',{checks},expired-1),/DENIED/);
 for(const key of Object.keys(checks)){
  const partial={...checks};delete partial[key];
  assert.throws(()=>act(pending,'review',{checks:partial},expired),/DENIED/);
 }
 for(const key of ['protected','disputed','verified'])assert.equal(act(pending,'review',{checks:{...checks,[key]:true}},expired).state,'frozen');
 const available=act(pending,'review',{checks},expired);
 const fresh=act(available,'hold',{org:other},expired+1);
 assert.equal(fresh.org,other);assert.equal(fresh.publicationId,null);assert.ok(!('oldData' in fresh));assert.ok(fresh.epoch>pending.epoch);
});
