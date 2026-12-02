import assert from 'node:assert/strict';
import {test} from 'node:test';
import {sha256} from '../scripts/j1-a/inputs.mjs';
import {acceptancePlan} from '../scripts/j3-j4/plan.mjs';
import {j4Authorization,j4Ready,j4Scope,j4Targets,verifyJ4ExecutionApproval} from '../scripts/j4/execution-binding.mjs';
import {j4FileOperationKeys,newJ4RunInputs} from '../scripts/j4/run-inputs.mjs';

function fixture(){
  const run='j4-1234567890abcdef';
  const runInputs=newJ4RunInputs(run);
  const binding={version:1,profile:'J4',scope:j4Scope,run,readiness:j4Ready,runInputs,targets:structuredClone(j4Targets(run)),
    scenario:acceptancePlan('J4'),authority:{qualification:{setupSiteKeys:{...runInputs.siteKeys},sourceRunId:runInputs.sourceRunId}}};
  const bindingSHA=sha256(JSON.stringify(binding));
  return {
    candidate:{binding,bindingSHA,realRun:'NOT_RUN'},
    approval:{authorization:j4Authorization,scope:j4Scope,bindingSHA,run,expiresAt:new Date(Date.now()+300_000).toISOString(),
      runInputsSHA:sha256(JSON.stringify(runInputs))},
  };
}
function rehash({candidate,approval}){
  candidate.bindingSHA=sha256(JSON.stringify(candidate.binding));
  approval.bindingSHA=candidate.bindingSHA;
  approval.runInputsSHA=sha256(JSON.stringify(candidate.binding.runInputs));
}

test('J4 formal admission accepts the exact approved fixture and orders every separate file operation key',()=>{
  const {candidate,approval}=fixture();
  const inputs=verifyJ4ExecutionApproval(candidate,approval);
  assert.deepEqual(inputs,candidate.binding.runInputs);
  const keys=j4FileOperationKeys(inputs.fileKeys);
  assert.throws(()=>keys.verifyComplete(),/J4_INCOMPLETE_FILE_KEYS/);
  for(const key of inputs.fileKeys.uploads)assert.equal(keys.next('uploads'),key);
  for(const key of inputs.fileKeys.references)assert.equal(keys.next('references'),key);
  keys.verifyComplete();
  assert.throws(()=>keys.next('uploads'),/J4_UNPLANNED_FILE_OPERATION/);
});

test('J4 formal admission rejects stale, changed, out-of-scope or enlarged inputs before execution',()=>{
  for(const [label,mutate,reason,update] of [
    ['expired',({approval})=>{approval.expiresAt=new Date(Date.now()-1).toISOString();},/JOINT_APPROVAL_WINDOW/],
    ['different run',({approval})=>{approval.run='j4-aaaaaaaaaaaaaaaa';},/J4_APPROVAL_RUN/],
    ['old inspection',({candidate})=>{candidate.binding.readiness='INSPECT_ONLY_PENDING_EXECUTION_PREFLIGHT';},/J4_CANDIDATE_INSPECTION_ONLY/,true],
    ['unapproved changes',({candidate})=>{candidate.binding.runInputs.fileKeys.uploads.reverse();},/J4_CANDIDATE_SHA/],
    ['duplicate keys',({candidate})=>{candidate.binding.runInputs.fileKeys.references[0]=candidate.binding.runInputs.fileKeys.uploads[0];},/J4_INPUT_KEYS/,true],
    ['different site key',({candidate})=>{candidate.binding.authority.qualification.setupSiteKeys.alice=candidate.binding.runInputs.siteKeys.bob;},/J4_CANDIDATE_SITES/,true],
    ['different target',({candidate})=>{candidate.binding.targets.restore.root='/private/tmp/not-approved';},/J4_CANDIDATE_TARGETS/,true],
    ['larger budget',({candidate})=>{candidate.binding.scenario.business.protectedHttp++;},/J4_CANDIDATE_BUDGET/,true],
  ]){
    const input=fixture();
    mutate(input);
    if(update)rehash(input);
    assert.throws(()=>verifyJ4ExecutionApproval(input.candidate,input.approval),reason,label);
  }
});

test('J4 approval consumption is exclusive and a finished receipt cannot be replaced',async()=>{
  const {mkdtempSync,readFileSync,realpathSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {createReceipt}=await import('../scripts/shared/joint-local-candidate.mjs');
  const {approval}=fixture();
  const root=mkdtempSync(join(realpathSync(tmpdir()),'ecv-j4-approval-unit-'));
  try{
    const update=createReceipt(root,approval,'1'.repeat(64));
    assert.throws(()=>createReceipt(root,approval,'1'.repeat(64)),{code:'EEXIST'});
    update({outcome:'STOPPED_AND_CLEANED'});
    assert.throws(()=>createReceipt(root,approval,'1'.repeat(64)),{code:'EEXIST'});
    assert.equal(JSON.parse(readFileSync(join(root,approval.run+'.json'))).outcome,'STOPPED_AND_CLEANED');
  }finally{rmSync(root,{recursive:true});}
});
