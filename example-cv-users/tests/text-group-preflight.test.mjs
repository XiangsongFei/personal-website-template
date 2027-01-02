import test from 'node:test';
import assert from 'node:assert/strict';
import {checkText,fixture,rehearse} from '../scripts/text-group-preflight.mjs';
import {randomUUID} from 'node:crypto';
for(const lane of ['translation','copy']){
 test(lane+' preflight matches one independent fictional scope, reports no authority or live calls',()=>{
  const m=fixture(lane),r=checkText(m);
  assert.equal(r.state,'METADATA_ONLY');assert.equal(r.productionApproved,false);assert.equal(r.credentialsVerified,false);
  assert.equal(r.liveDispatches,0);assert.equal(r.limit,1);
  assert.ok(!JSON.stringify(r).includes(m.routes[lane]));
  for(const change of [
   m=>{m.confirmation=''},m=>{m.metadata.used=1},m=>{m.metadata.requested=2},
   m=>{m.metadata.approval.state='stopped'},m=>{m.metadata.approval.issuedAt=0},
   m=>{m.metadata.approval.until=1},m=>{m.metadata.status.receipt.action='stop'},
   m=>{m.metadata.status.version++},m=>{m.metadata.approval.ticket=randomUUID()},
   m=>{m.metadata.trial.simulatedReviewer.expiresAt=1},
   m=>{m.routes[lane==='translation'?'copy':'translation']=m.routes[lane]},
   m=>{m.routes.enterprise=randomUUID()},m=>{m.metadata.bindings[3]='ECV_COMPANY_TRANSLATION_KEY'},
   m=>{m.allocation.maxNanoUSD=1},m=>{m.allocation.operatorConfirmed=false},
   m=>{m.allocation.ticket=randomUUID()},m=>{m.metadata.approval.purpose='invalid'},
  ]){
    const bad=fixture(lane);change(bad);assert.equal(checkText(bad).state,'BLOCKED');
  }
 });
 for(const scenario of ['success','timeout'])test(lane+' gateway rehearsal '+scenario+' and restart',async()=>{
  const r=await rehearse(lane,scenario,'REHEARSE-OFFLINE');
  assert.equal(r.state,'OFFLINE_PASS');assert.equal(r.syntheticDispatches,1);assert.equal(r.liveDispatches,0);
  if(scenario==='success'){assert.equal(r.manualConfirmation,true);assert.equal(r.manualSave,true);assert.equal(r.reopened,true);}
  else assert.equal(r.frozen,true);
 });
}
test('explicit rehearsal confirmation required; concurrent fake transports cannot replace each other',async()=>{
 assert.equal((await rehearse('translation','success','')).state,'BLOCKED');
 const results=await Promise.all([rehearse('translation','success','REHEARSE-OFFLINE'),rehearse('copy','success','REHEARSE-OFFLINE')]);
 assert.equal(results.filter(r=>r.state==='OFFLINE_PASS').length,1);
 assert.ok(results.some(r=>r.code==='REHEARSAL_IN_PROGRESS'));
});
