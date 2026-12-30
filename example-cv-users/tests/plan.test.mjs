import test from 'node:test';
import assert from 'node:assert/strict';
import {simulatedPlan} from '../lib/recruitment/simulated-plan.node.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
function setup(t){
 const root=mkdtempSync(join(tmpdir(),'plan-'));
 const m={role:'operator',actor:'op',expires:1e12,active:true,organizations:['a','b']};
 const c={simulation:true,approved:true,expires:1e12};
 let now=100000;
 const open=()=>simulatedPlan(join(root,'demo.db'),{operator:()=>m,company:id=>({...c,id}),clock:()=>now});
 const db=open();t.after(()=>{db.close();rmSync(root,{recursive:true});});
 return {db,open,m,c,time:n=>{now=n;}};
}
const trial={org:'a',expected:0,request:'grant1',action:'grant',ref:'trial'};
const use={...trial,ref:'grant1',action:'use',request:'use1',expected:1,units:9};
test('serialized grants, duplicate requests, failure rollback and restart',t=>{
 const {db,open}=setup(t),b=open();t.after(()=>b.close());
 db.change(trial);assert.equal(b.change(trial).replay,true);
 assert.throws(()=>b.change({...trial,ref:'standard'}),/CONFLICT/);
 db.change(use);assert.throws(()=>b.change({...use,request:'also'}),/STALE/);
 assert.throws(()=>b.change({...use,request:'over',expected:2}),/LIMIT/);
 assert.equal(b.report('a').available,1);
 const ret={...trial,action:'return',ref:'use1',expected:2,request:'refund'};
 b.change(ret);assert.equal(db.report('a').available,10);
 assert.throws(()=>b.change({...ret,expected:3,request:'double'}),/NO_USE/);
 assert.equal(db.audit('a').length,3);assert.equal(db.report('b').available,0);
 const fresh=open();try{assert.deepEqual(fresh.report('a'),db.report('a'));}finally{fresh.close();}
});
test('expiry, one trial, cancellation and no cross-period return',t=>{
 const {db,time}=setup(t);db.change(trial);db.change(use);
 time(100000+7*86400000);assert.equal(db.report('a').available,0);
 assert.equal(db.report('a').current.state,'expired');
 const grant={...trial,request:'next',expected:2};
 assert.throws(()=>db.change(grant),/TRIAL_USED/);
 db.change({...grant,ref:'standard'});assert.equal(db.report('a').available,50);
 assert.throws(()=>db.change({...trial,action:'return',ref:'use1',request:'old',expected:3}),/NO_USE/);
 db.change({...trial,ref:'next',request:'stop',action:'cancel',expected:3});
 assert.equal(db.report('a').available,0);time(1);assert.throws(()=>db.report('a'),/CLOCK/);
});
test('authority and certification rechecked on every operation',t=>{
 const {db,m,c}=setup(t);c.simulation=false;assert.throws(()=>db.change(trial),/SYNTHETIC_ONLY/);
 c.simulation=true;db.change(trial);c.approved=false;
 assert.equal(db.report('a').available,0);assert.throws(()=>db.change(use),/INACTIVE/);
 m.role='auditor';assert.equal(db.audit('a').length,1);assert.throws(()=>db.change(use),/DENIED/);
 m.active=false;assert.throws(()=>db.report('a'),/DENIED/);
});
test('paused allocation stops use and preserves the original expiry and balances',t=>{
 const {db,time,m}=setup(t);
 db.change(trial);db.change(use);
 const original=db.report('a').current.expires;
 const pause={...trial,expected:2,action:'pause',ref:'grant1',request:'pause'};
 db.change(pause);
 assert.equal(db.report('a').available,0);
 assert.equal(db.report('a').current.state,'paused');
 assert.throws(()=>db.change({...use,expected:3,units:1,request:'blocked'}),/LIMIT/);
 assert.throws(()=>db.change({...trial,expected:3,ref:'standard',request:'overlap'}),/PLAN/);
 const resume={...pause,expected:3,action:'resume',request:'resume'};
 m.active=false;assert.throws(()=>db.change(resume),/DENIED/);
 m.active=true;db.change(resume);
 assert.equal(db.report('a').available,1);assert.equal(db.report('a').current.expires,original);
 db.change({...pause,expected:4,request:'pause2'});
 time(original);assert.equal(db.report('a').current.state,'expired');
 assert.throws(()=>db.change({...resume,request:'late',expected:5}),/NO_PLAN/);
 assert.equal(db.audit('a').length,5);
});
test('isolated HR balance uses membership and one fixed unit per simulated action',async t=>{
 const {simulatedAccess}=await import('../lib/recruitment/simulated-access.node.mjs');
 const {db}=setup(t);
 const m={actor:'one',role:'hr',org:'a',active:true,simulation:true,verified:true,expires:200000};
 const client=simulatedAccess(db,{membership:()=>m,clock:()=>100000});
 assert.equal(client.summary().remaining,0);
 db.change(trial);
 const first={request:'request1',version:1,grant:trial.request};
 client.consume(first);assert.equal(client.consume(first).replay,true);
 assert.equal(client.summary().remaining,9);
 m.org='b';assert.equal(client.summary().remaining,0);
 assert.throws(()=>client.consume({...first,version:0}),/LIMIT/);
 m.org='a';m.expires=100000;assert.throws(()=>client.summary(),/DENIED/);
 m.expires=200000;m.role='viewer';assert.throws(()=>client.consume(first),/DENIED/);
 m.role='owner';
 db.change({...trial,action:'pause',ref:trial.request,expected:2,request:'pause'});
 assert.equal(client.summary().remaining,0);
 assert.throws(()=>client.consume({...first,request:'failed',version:3}),/LIMIT/);
});
