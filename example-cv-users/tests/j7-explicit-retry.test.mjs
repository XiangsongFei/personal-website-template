import assert from 'node:assert/strict';
import test from 'node:test';
import {sha256} from '../scripts/j1-a/inputs.mjs';
import {mediaProfile} from '../scripts/j6/media-execution-binding.mjs';
import {makeMediaApproval,verifyMediaApproval} from '../scripts/j6/media-preauthorization.mjs';
import {explicitJ7Authorization,explicitJ7AuthoritySource,j7LegacyStopAnchor} from '../scripts/j7/explicit-retry.mjs';

const digest='d'.repeat(64);
function fixture(run='j7-0123456789abcdef'){
  const profile=mediaProfile(run);
  const retry={firstRun:'j7-fedcba9876543210',firstStop:'LEGACY_STOP_REASON_UNCLASSIFIED',
    evidenceSHA:digest,authorityPath:'/sample/.goal-b-local-authority/authority.json',authoritySHA:digest};
  const binding={run,profile:profile.stage,scope:profile.scope,ready:'EXPLICIT_J7_RETRY_APPROVAL_REQUIRED',
    sourceHead:'e'.repeat(40),pinnedRuntime:{worker:{entry:digest}},inputs:{},externalRequests:0,cloudUSD:0,retry};
  const candidate={binding,bindingSHA:sha256(JSON.stringify(binding)),realRun:'NOT_RUN'};
  return {candidate,approval:{authorization:explicitJ7Authorization,scope:profile.scope,run,bindingSHA:candidate.bindingSHA,
    sourceHead:binding.sourceHead,workerSHA:digest,inputsSHA:sha256(JSON.stringify(binding.inputs)),firstStop:retry.firstStop,
    firstRun:retry.firstRun,firstEvidenceSHA:retry.evidenceSHA,authorityPath:retry.authorityPath,authoritySHA:digest,
    authoritySource:explicitJ7AuthoritySource,attempt:2,expiresAt:new Date(Date.now()+3_000).toISOString()}};
}

test('legacy J7 stop requires express authorization and cannot use the standing mint',()=>{
  const {candidate,approval}=fixture();
  assert.throws(()=>makeMediaApproval(candidate,approval.authorityPath,digest),/J7_RETRY_EXPLICIT_APPROVAL_REQUIRED/);
  assert.throws(()=>verifyMediaApproval(candidate,{...approval,authorization:'APPROVED_FROM_GOAL_B_STANDING_LOCAL_AUTHORITY'}));
  assert.throws(()=>verifyMediaApproval(candidate,{...approval,authoritySource:'USER_STANDING_LOCAL_PREAUTHORIZATION'}));
  assert.throws(()=>verifyMediaApproval(candidate,{...approval,attempt:3}),/J7_RETRY_ATTEMPT/);
  assert.throws(()=>verifyMediaApproval(candidate,{...approval,expiresAt:new Date(0).toISOString()}),/JOINT_APPROVAL_WINDOW/);
});

test('explicit J7 retry requires the first run as a separate binding and cannot authorize another stage',()=>{
  const {candidate,approval}=fixture();
  assert.throws(()=>verifyMediaApproval(candidate,{...approval,firstEvidenceSHA:'a'.repeat(64)}));
  assert.throws(()=>j7LegacyStopAnchor({firstRun:approval.firstRun},approval.run,'/sample'),/J7_RETRY_LEGACY_WITNESS/);
  assert.throws(()=>j7LegacyStopAnchor({firstRun:approval.run},approval.run,'/sample'),/J7_RETRY_REUSED_RUN/);
  const other=fixture('j6-b-0123456789abcdef');
  assert.throws(()=>verifyMediaApproval(other.candidate,other.approval),/J7_RETRY_APPROVAL_SCOPE/);
});
