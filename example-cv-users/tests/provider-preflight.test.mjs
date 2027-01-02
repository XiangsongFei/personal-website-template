import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as id} from 'node:crypto';
import {preflight} from '../scripts/trial/provider-preflight.mjs';
import {trialOrg as org} from '../lib/recruitment-review/trial.mjs';
const plan=()=>({org,owner:id(),reviewer:id(),until:Date.now()+600000,mode:'provider',hold:60000,requests:6,cap:360000,
 rate:{model:'gpt-6.2-sol',priceId:'offline-fixture-only',inputRate:1,outputRate:2,maxInput:50000,maxOutput:5000},
 providerBatch:{policy:'independent-pilot-v2',batchId:id(),approvedNanoUSD:360000,requestLimit:6,approvalDigest:'a'.repeat(64),approved:true,enabled:true},
 providerReview:{exclusive:true,verifiedPrices:true,syntheticOnly:true,verifiedSubjects:true}});
function fixture(){
 const p=plan();
 return {plan:p,projection:{mode:'private-v1',workspace:org,bindingName:'ECV_TRIAL_ENTERPRISE_KEY',batchId:p.providerBatch.batchId,
  allocationDigest:p.providerBatch.approvalDigest,dedicatedEnterpriseBindingRecorded:true,independentApprovalRecorded:true,
  formalReviewSeatRecorded:true,isolated:true,noExternalContact:true,remainingCalls:6,remainingNanoUSD:360000}};
}
test('static readiness never certifies approval, binding or a real call',()=>{
 const result=preflight(fixture());
 assert.equal(result.stage,'STATIC_CHECKS_PASS');
 assert.equal(result.execution,'NOT_RUN');
 assert.equal(result.approval,'NOT_VERIFIED');
 assert.equal(result.binding,'NOT_VERIFIED');
 assert.equal(result.modelCalls,0);
 assert.equal(result.tasks.length,6);
});
test('reject absent records, wrong binding/route, budget, expiry and simulation reviewer',()=>{
 for(const [key,value] of Object.entries({mode:'off',workspace:id(),batchId:id(),allocationDigest:'b'.repeat(64),
  bindingName:'PERSONAL_AI',dedicatedEnterpriseBindingRecorded:false,independentApprovalRecorded:false,formalReviewSeatRecorded:false,
  isolated:false,noExternalContact:false,remainingCalls:5,remainingNanoUSD:359999})){
   const input=fixture();input.projection[key]=value;
   assert.equal(preflight(input).stage,'BLOCKED',key);
 }
 for(const patch of [{reviewer:'bad'},{mode:'simulated'},{simulatedReviewer:{}},{until:0}]){
  const input=fixture();Object.assign(input.plan,patch);assert.equal(preflight(input).stage,'BLOCKED');
 }
 assert.equal(preflight({}).stage,'BLOCKED');
});

import {decide} from '../scripts/trial/native.mjs';
import {planStamp} from '../lib/recruitment-review/trial.mjs';
import {createHash} from 'node:crypto';
test('a formal decision needs a second readback and never retries mutation on ambiguity',async()=>{
 const {plan:p}=fixture();
 const stamp=createHash('sha256').update(JSON.stringify(planStamp(p))).digest('hex');
 const record={org:p.org,stamp,synthetic:true,certified:false,role:'review',mode:'provider',state:'submitted',version:1};
 let actions=[];
 const api=async cmd=>{
  actions.push(cmd.action);
  if(cmd.action==='grant')return {...record,state:'test_only',version:2};
  return record; // persistent read does not agree with the write response
 };
 await assert.rejects(decide(api,p,'grant','grant@1@'+stamp),/CHECK_DECISION_READBACK/);
 assert.deepEqual(actions,['status','grant','status']);
});
