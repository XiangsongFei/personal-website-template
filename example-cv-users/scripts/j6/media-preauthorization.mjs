import assert from 'node:assert/strict';
import {closeSync,fsyncSync,lstatSync,openSync,realpathSync,writeFileSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {checkedFile,sha256} from '../j1-a/inputs.mjs';
import {privateJson,verifyApproval} from '../shared/joint-local-candidate.mjs';
import {explicitJ7Authorization,explicitJ7AuthoritySource,j7LegacyStopAnchor} from '../j7/explicit-retry.mjs';
import {mediaRun,mediaProfile} from './media-execution-binding.mjs';

const authoritySource='USER_STANDING_LOCAL_PREAUTHORIZATION';
const authorization='APPROVED_FROM_GOAL_B_STANDING_LOCAL_AUTHORITY';
const localStages=['J6-A','J6-B','J6-C','J7-LOCAL-MOCK','J2-C2'];
const extras=['sourceHead','workerSHA','inputsSHA','authorityPath','authoritySHA','authoritySource','attempt'];

export function durableMediaJson(path,value){
  const bytes=Buffer.from(JSON.stringify(value,null,2)+'\n');
  const descriptor=openSync(path,'wx',0o600);
  try{writeFileSync(descriptor,bytes);fsyncSync(descriptor);}finally{closeSync(descriptor);}
  const parent=openSync(dirname(path),'r');
  try{fsyncSync(parent);}finally{closeSync(parent);}
  return sha256(bytes);
}

export function goalBMediaAuthority(authorityPath,authoritySHA,stage){
  const directory=dirname(authorityPath),metadata=lstatSync(directory);
  assert.ok(basename(authorityPath)==='authority.json'&&basename(directory)==='.goal-b-local-authority'&&
    metadata.isDirectory()&&metadata.uid===process.getuid()&&(metadata.mode&0o777)===0o700&&
    realpathSync(directory)===directory&&/^[a-f0-9]{64}$/.test(authoritySHA),'J6_B_AUTHORITY_PATH');
  const authority=privateJson(authorityPath,directory,authoritySHA);
  assert.equal(authority.goal,'Goal B');
  assert.equal(authority.source,authoritySource);
  assert.deepEqual(authority.stages,localStages);
  const {execution}=authority;
  assert.equal(execution.target,'fresh-dedicated-local');
  assert.equal(execution.data,'synthetic-only');
  assert.deepEqual([execution.externalServiceRequests,execution.cloudUSD,execution.liveStagesInParallel,
    execution.maxAttemptsPerStage,execution.approvalTTLMinutes],[0,0,0,2,60]);
  const alpha=privateJson(join(directory,'J6-A-01.json'),directory);
  assert.equal(alpha.stage,'J6-A');
  assert.equal(alpha.attempt,1);
  assert.equal(alpha.authoritySHA,authoritySHA);
  assert.equal(alpha.outcome,'J6_A_NATIVE_PASS_CLEANED');
  assert.equal(alpha.run,authority.explicitlyApprovedFirstJ6A.run);
  assert.equal(alpha.bindingSHA,authority.explicitlyApprovedFirstJ6A.bindingSHA);
  const receipt=JSON.parse(checkedFile(alpha.receipt,alpha.receiptSHA));
  assert.equal(receipt.outcome,alpha.outcome);
  assert.equal(receipt.bindingSHA,alpha.bindingSHA);
  assert.equal(receipt.evidenceSHA,alpha.evidenceSHA);
  checkedFile(receipt.evidence,alpha.evidenceSHA);
  if(stage==='J6-C'){
    const beta=privateJson(join(directory,'J6-B-01.json'),directory);
    assert.equal(beta.stage,'J6-B');
    assert.equal(beta.attempt,1);
    assert.equal(beta.authoritySHA,authoritySHA);
    assert.equal(beta.outcome,'J6_B_NATIVE_PASS_CLEANED');
    const betaReceipt=JSON.parse(checkedFile(beta.receipt,beta.receiptSHA));
    assert.deepEqual([betaReceipt.outcome,betaReceipt.bindingSHA,betaReceipt.evidenceSHA],
      [beta.outcome,beta.bindingSHA,beta.evidenceSHA]);
    checkedFile(betaReceipt.evidence,beta.evidenceSHA);
  }
  if(stage==='J7'||stage==='J2-C2'){
    for(const [name,outcome] of [['J6-B','J6_B_NATIVE_PASS_CLEANED'],['J6-C','J6_C_NATIVE_PASS_CLEANED']]){
      const record=privateJson(join(directory,name+'-01.json'),directory);
      assert.deepEqual([record.stage,record.attempt,record.authoritySHA,record.outcome],[name,1,authoritySHA,outcome]);
      const receipt=JSON.parse(checkedFile(record.receipt,record.receiptSHA));
      assert.deepEqual([receipt.outcome,receipt.bindingSHA,receipt.evidenceSHA],[outcome,record.bindingSHA,record.evidenceSHA]);
      checkedFile(receipt.evidence,record.evidenceSHA);
    }
  }
  return directory;
}

export function makeMediaApproval(candidate,authorityPath,authoritySHA){
  const {binding,bindingSHA}=candidate;
  assert.equal(binding.retry,undefined,'J7_RETRY_EXPLICIT_APPROVAL_REQUIRED');
  const approval={authorization,scope:mediaProfile(binding.run).scope,run:binding.run,bindingSHA,sourceHead:binding.sourceHead,
    workerSHA:binding.pinnedRuntime.worker.entry,inputsSHA:sha256(JSON.stringify(binding.inputs)),authorityPath,authoritySHA,
    authoritySource,attempt:1,expiresAt:new Date(Date.now()+3_600_000).toISOString()};
  verifyMediaApproval(candidate,approval);
  return approval;
}

export function verifyMediaApproval(candidate,approval,mediaRoot){
  const {binding,bindingSHA}=candidate;
  assert.equal(candidate.realRun,'NOT_RUN');
  const profile=mediaProfile(binding.run);
  assert.equal(binding.scope,profile.scope);
  assert.equal(binding.profile,profile.stage);
  const retry=binding.retry;
  assert.ok(!retry||profile.j7,'J7_RETRY_APPROVAL_SCOPE');
  assert.equal(binding.ready,retry?'EXPLICIT_J7_RETRY_APPROVAL_REQUIRED':'LOCAL_PREAUTHORIZATION_READY');
  assert.equal(binding.externalRequests,0);
  assert.equal(binding.cloudUSD,0);
  assert.equal(bindingSHA,sha256(JSON.stringify(binding)));
  verifyApproval(approval,{scope:profile.scope,bindingSHA,authorization:retry?explicitJ7Authorization:authorization},
    mediaRun,retry?[...extras,'firstStop','firstRun','firstEvidenceSHA']:extras);
  assert.equal(approval.authoritySource,retry?explicitJ7AuthoritySource:authoritySource);
  assert.equal(approval.attempt,retry?2:1,'J7_RETRY_ATTEMPT');
  if(retry){
    assert.deepEqual([approval.firstStop,approval.firstRun,approval.firstEvidenceSHA,approval.authorityPath,approval.authoritySHA],
      [retry.firstStop,retry.firstRun,retry.evidenceSHA,retry.authorityPath,retry.authoritySHA]);
    assert.deepEqual(j7LegacyStopAnchor(retry,binding.run,mediaRoot??profile.root),retry,'J7_RETRY_EVIDENCE_DRIFT');
  }
  assert.equal(approval.run,binding.run);
  assert.equal(approval.sourceHead,binding.sourceHead);
  assert.equal(approval.workerSHA,binding.pinnedRuntime.worker.entry);
  assert.equal(approval.inputsSHA,sha256(JSON.stringify(binding.inputs)));
  return goalBMediaAuthority(approval.authorityPath,approval.authoritySHA,profile.stage);
}
