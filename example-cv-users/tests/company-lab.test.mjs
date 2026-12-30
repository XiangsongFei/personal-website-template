import {companyLab}from'../lib/recruitment/simulated-workspace.node.mjs';
import test from'node:test';
import assert from'node:assert/strict';
test('verification, member scope, separated meters, moderation, expiry',async t=>{
 const s=companyLab();t.after(()=>s.close());
 const act=(a,b)=>s.run(a,b,s.info().seq),o=b=>act('owner',b),m=b=>act('member',b),ops=b=>act('ops',b);
 await assert.rejects(ops('trial'));await o('apply');await assert.rejects(o('approve'));
 await ops('reject');await o('apply');await ops('approve');await o('join');await ops('trial');
 await assert.rejects(s.run('owner','assign',1));await assert.rejects(m('spend'));await o('assign');
 await o('ai');await m('ai');const r=await m('spend');assert.equal(r.ai.mine.calls,1);assert.equal(r.ai.team.calls,2);
 assert.equal(r.recruiting,9);await ops('return');await assert.rejects(ops('return'));assert.equal(s.info().recruiting,10);
 await ops('pause');await assert.rejects(o('ai'));await ops('resume');await m('report');await ops('suspend');
 await assert.rejects(o('spend'));await assert.rejects(m('ai'));await ops('clear');await m('leave');await assert.rejects(m('spend'));
 await ops('week');assert.equal(s.info().plan,'expired');await assert.rejects(ops('trial'));
 await ops('standard');assert.equal(s.info().recruiting,50);await ops('month');assert.equal(s.info().status,'expired');
 await assert.rejects(o('ai'));assert.equal(s.info().recruiting,0);
});
test('simulated member usage remains distinct from the owner summary',async t=>{
 const s=companyLab();t.after(()=>s.close());
 const run=(actor,action)=>s.run(actor,action,s.info().seq);
 for(const [role,action] of [['owner','apply'],['ops','approve'],['ops','trial'],['owner','join'],['owner','assign'],['owner','ai'],['member','ai']])await run(role,action);
 const r=await run('member','ai');
 assert.equal(r.ai.mine.calls,2);assert.equal(r.ai.perspective,'member');
 assert.equal(s.info().ai.team.calls,3);assert.equal(s.info().ai.mine.calls,1);
 assert.equal(s.info().ai.perspective,'owner');
});
