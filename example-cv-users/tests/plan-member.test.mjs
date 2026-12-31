import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {simulatedPlan} from '../lib/recruitment/simulated-plan.node.mjs';
import {simulatedAccess} from '../lib/recruitment/simulated-access.node.mjs';

function make(t){
 const root=mkdtempSync(join(tmpdir(),'plan-member-'));
 t.after(()=>rmSync(root,{recursive:true}));
 let now=1000;
 const clock=()=>now;
 const open=()=>simulatedPlan(join(root,'local.db'),{
  clock,operator:()=>({actor:'operator',role:'operator',active:true,expires:1e12,organizations:['a','b']}),
  company:id=>({id,approved:true,simulation:true,expires:1e12})
 });
 const db=open(),peer=open();
 t.after(()=>{peer.close();db.close()});
 const who={actor:'lea',org:'a',role:'hr',active:true,verified:true,simulation:true,expires:1e12,memberLimit:1};
 const access=ledger=>simulatedAccess(ledger,{clock,membership:()=>who});
 const grant={org:'a',action:'grant',expected:0,request:'issue',ref:'trial'};
 db.change(grant);
 return {db,peer,grant,who,access,advance:days=>{now+=days*86400000}};
}
const first={request:'one',version:1,grant:'issue'};
test('one operator, two members, duplicate receipt, refund and independent caps',t=>{
 const {db,peer,grant,who,access}=make(t);
 const a=access(db),b=access(peer);
 a.consume(first);
 assert.equal(b.consume(first).replay,true);
 assert.throws(()=>b.consume({...first,version:2,request:'two',memberLimit:10}),/MEMBER_LIMIT/);
 assert.equal(db.report('a').available,9);
 assert.equal(b.summary().remaining,0);
 who.actor='lea-jr';
 assert.equal(a.summary().remaining,1);
 b.consume({...first,version:2});
 assert.equal(a.summary().remaining,0);
 const ref=db.audit('a')[1].request;
 db.change({...grant,expected:3,request:'restore',ref,action:'return'});
 assert.equal(b.summary().remaining,0);
 who.actor='lea';
 assert.equal(b.summary().remaining,1);
 b.consume({...first,version:4,request:'three'});
 assert.equal(db.report('a').available,8);
 assert.equal(a.summary().remaining,0);
 assert.equal(db.audit('a').length,5);
});
test('honor previous in-period use when assigning a cap and reset it only on the next grant',t=>{
 const {db,peer,grant,who,access,advance}=make(t);
 delete who.memberLimit;
 const client=access(db);
 client.consume(first);
 assert.equal(client.summary().remaining,9);
 who.memberLimit=1;
 assert.equal(access(peer).summary().remaining,0);
 db.change({...grant,org:'b'});
 who.org='b';
 assert.equal(client.summary().remaining,1);
 who.org='a';advance(7);
 assert.equal(client.summary().remaining,0);
 db.change({...grant,expected:2,request:'renew',ref:'standard'});
 assert.equal(client.summary().remaining,1);
 who.memberLimit=0;
 assert.equal(client.summary().remaining,0);
 assert.throws(()=>client.consume({version:3,request:'x',grant:'renew'}),/MEMBER_LIMIT/);
 for(const invalid of [null,'50',-1,1.5,Infinity]){
  who.memberLimit=invalid;
  assert.throws(()=>client.summary(),/MEMBER_LIMIT/);
 }
 assert.equal(db.report('a').available,50);
});
