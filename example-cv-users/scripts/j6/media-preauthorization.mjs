import assert from 'node:assert/strict';
import {closeSync,existsSync,fsyncSync,lstatSync,openSync,realpathSync,writeFileSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {checkedFile,sha256} from '../j1-a/inputs.mjs';
import {privateJson,verifyApproval} from '../shared/joint-local-candidate.mjs';
import {j7PendingWrites,readJ6BEvidence} from './media-scene-evidence.mjs';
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
  if(stage==='J7'){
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

function verifyClosedJ7FirstAttempt({path,sha256:digest},ledger,authoritySHA,run,budget){
  const directory=dirname(path);
  const record=privateJson(path,directory,digest);
  const claim=privateJson(join(ledger,'J7-LOCAL-MOCK-01.claim.json'),ledger);
  assert.equal(claim.authoritySHA,authoritySHA);
  assert.equal(claim.stage,'J7-LOCAL-MOCK');
  assert.equal(claim.attempt,1);
  assert.notEqual(claim.run,run,'J7_RETRY_SAME_RUN');
  assert.equal(directory,join(mediaProfile(run).root,claim.run));
  assert.equal(basename(path),'post-formal-reconciliation.json');
  const prior=privateJson(join(directory,'candidate.json'),directory);
  assert.equal(prior.bindingSHA,claim.bindingSHA);
  assert.equal(sha256(JSON.stringify(prior.binding)),claim.bindingSHA);
  assert.deepEqual(prior.binding.budgets,budget,'J7_RETRY_BUDGET_DRIFT');
  const receipt=privateJson(join(directory,claim.run+'.json'),directory);
  assert.equal(receipt.run,claim.run);
  assert.equal(receipt.bindingSHA,claim.bindingSHA);
  assert.equal(receipt.approvalSHA,claim.approvalSHA);
  assert.equal(receipt.outcome,'STOPPED_WITH_CLOSED_PRIVATE_EVIDENCE');
  assert.ok(receipt.closed&&receipt.ports&&!receipt.removed);
  assert.equal(receipt.evidence,join(directory,claim.run+'-scene.jsonl'));
  checkedFile(receipt.evidence,record.originalEvidenceSHA);
  const rows=readJ6BEvidence(receipt.evidence,claim.run);
  const [usage,retirement]=rows.slice(-2);
  assert.equal(usage.kind,'usage');
  assert.equal(usage.data.fault,undefined,'J7_RETRY_BUDGET_FAULT');
  assert.equal(retirement.kind,'retirement');
  assert.ok(retirement.data.verified&&retirement.data.foundation.verified&&retirement.data.errors.length===0);
  assert.deepEqual(j7PendingWrites(rows),[],'J7_RETRY_UNRESOLVED_WRITE');
  const {closed}=rows.findLast(row=>row.kind==='qualification').data;
  assert.ok(closed.gatesClosed&&Object.entries(closed).filter(([name])=>name!=='gatesClosed').every(([,value])=>value===0));
  const {proof}=record;
  assert.ok(record.databaseStopped&&proof.loopbackSocketOnly&&proof.run===claim.run);
  assert.deepEqual([proof.projectRevision,proof.projectReceipts,proof.authSessions,proof.refreshTokens],[1,0,0,0]);
  assert.ok(proof.aiStates.length===3&&proof.aiStates.every(row=>row.state==='complete'&&row.units===576));
  assert.ok(!existsSync(join(prior.binding.target.data,'postmaster.pid'))&&
    !existsSync(join(prior.binding.target.socket,'.s.PGSQL.'+prior.binding.target.postgresSocketPort)),'J7_RETRY_PRIOR_TARGET_ACTIVE');
}

export function makeMediaApproval(candidate,authorityPath,authoritySHA,closedFirstAttempt){
  const {binding,bindingSHA}=candidate;
  const approval={authorization,scope:mediaProfile(binding.run).scope,run:binding.run,bindingSHA,sourceHead:binding.sourceHead,
    workerSHA:binding.pinnedRuntime.worker.entry,inputsSHA:sha256(JSON.stringify(binding.inputs)),authorityPath,authoritySHA,
    authoritySource,attempt:closedFirstAttempt?2:1,...(closedFirstAttempt?{closedFirstAttempt}:{}),
    expiresAt:new Date(Date.now()+3_600_000).toISOString()};
  verifyMediaApproval(candidate,approval);
  return approval;
}

export function verifyMediaApproval(candidate,approval){
  const {binding,bindingSHA}=candidate;
  assert.equal(candidate.realRun,'NOT_RUN');
  const profile=mediaProfile(binding.run);
  assert.equal(binding.scope,profile.scope);
  assert.equal(binding.profile,profile.stage);
  assert.equal(binding.ready,'LOCAL_PREAUTHORIZATION_READY');
  assert.equal(binding.externalRequests,0);
  assert.equal(binding.cloudUSD,0);
  assert.equal(bindingSHA,sha256(JSON.stringify(binding)));
  verifyApproval(approval,{scope:mediaProfile(binding.run).scope,bindingSHA,authorization},mediaRun,approval.attempt===2?[...extras,'closedFirstAttempt']:extras);
  assert.equal(approval.authoritySource,authoritySource);
  assert.ok(approval.attempt===1&&approval.closedFirstAttempt===undefined||
    approval.attempt===2&&profile.j7&&approval.closedFirstAttempt,'J6_MEDIA_ATTEMPT_SCOPE');
  assert.equal(approval.run,binding.run);
  assert.equal(approval.sourceHead,binding.sourceHead);
  assert.equal(approval.workerSHA,binding.pinnedRuntime.worker.entry);
  assert.equal(approval.inputsSHA,sha256(JSON.stringify(binding.inputs)));
  const ledger=goalBMediaAuthority(approval.authorityPath,approval.authoritySHA,profile.stage);
  if(approval.attempt===2)verifyClosedJ7FirstAttempt(approval.closedFirstAttempt,ledger,approval.authoritySHA,binding.run,binding.budgets);
  return ledger;
}
