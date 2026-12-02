import assert from 'node:assert/strict';
import {existsSync,lstatSync,realpathSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {sha256} from '../j1-a/inputs.mjs';
import {j5NativeTarget} from '../j5/native-target.mjs';
import {j7PendingWrites,readJ6BEvidence} from '../j6/media-scene-evidence.mjs';
import {privateJson} from '../shared/joint-local-candidate.mjs';
import {j7LocalBudget,j7LocalScope,j7RunPattern} from './native-contract.mjs';

export const explicitJ7Authorization='APPROVED_TO_START_ONE_LOCAL_REAL_J7_MOCK_RETRY';
export const explicitJ7AuthoritySource='USER_EXPLICIT_EXACT_LOCAL_J7_RETRY';

// This pre-instrumentation receipt has no evidence digest. Limit the exception
// to the retained stop that was independently reconciled before retry work
// began. Other stops must not enter this explicit legacy path.
const legacy=Object.freeze({
  run:'j7-8e61019ad1ee7428',
  claimSHA:'4a7417ec0cfe0597511b500e0343a85d6bbd941571aa73bb0718b0d0b7ba1c82',
  receiptSHA:'51487290acbc17aaa2c8013c996818474f9aa335485cc6aad784f26f523c76c4',
  evidenceSHA:'b63e3630f1a4d1f435355e160571f1115859ce703974529197857c6bb270e405',
  reconciliationSHA:'3c89dc470e48318dde8127fed9214bd77b02214bf1e6429965d83b696c34687f',
});

export function j7LegacyStopAnchor({firstRun,authorityPath,authoritySHA},run,mediaRoot){
  assert.match(firstRun,j7RunPattern);
  assert.match(run,j7RunPattern);
  assert.notEqual(run,firstRun,'J7_RETRY_REUSED_RUN');
  assert.equal(firstRun,legacy.run,'J7_RETRY_LEGACY_WITNESS');
  assert.equal(basename(authorityPath),'authority.json');
  const ledger=dirname(authorityPath);
  assert.equal(basename(ledger),'.goal-b-local-authority');
  assert.match(authoritySHA,/^[a-f0-9]{64}$/);
  privateJson(authorityPath,ledger,authoritySHA);
  const claimPath=join(ledger,'J7-LOCAL-MOCK-01.claim.json');
  const {claimSHA,receiptSHA,evidenceSHA,reconciliationSHA}=legacy;
  const claim=privateJson(claimPath,ledger,claimSHA);
  assert.deepEqual([claim.stage,claim.attempt,claim.run,claim.authoritySHA],['J7-LOCAL-MOCK',1,firstRun,authoritySHA]);
  assert.equal(claim.authorizationSource,'USER_STANDING_LOCAL_PREAUTHORIZATION');

  const directory=join(mediaRoot,firstRun);
  const receiptPath=join(directory,firstRun+'.json');
  const receipt=privateJson(receiptPath,directory,receiptSHA);
  const prior=privateJson(join(directory,'candidate.json'),directory);
  assert.equal(prior.bindingSHA,sha256(JSON.stringify(prior.binding)));
  assert.deepEqual([receipt.bindingSHA,receipt.approvalSHA,receipt.controllerPid],
    [claim.bindingSHA,claim.approvalSHA,claim.controllerPid]);
  const claimTime=Date.parse(claim.startedAt),start=Date.parse(receipt.startedAt),end=Date.parse(receipt.endedAt);
  assert.ok(claimTime<=start&&start<end,'J7_RETRY_PRIOR_TIMELINE');
  const priorApproval=privateJson(join(directory,'approval.json'),directory,claim.approvalSHA);
  assert.deepEqual([priorApproval.run,priorApproval.bindingSHA,priorApproval.authoritySHA,priorApproval.attempt],
    [firstRun,claim.bindingSHA,authoritySHA,1]);
  assert.deepEqual([prior.bindingSHA,prior.binding.scope,prior.binding.run],[claim.bindingSHA,j7LocalScope,firstRun]);
  assert.deepEqual([receipt.run,receipt.scope,receipt.outcome,receipt.closed,receipt.ports,receipt.removed,receipt.reason],
    [firstRun,j7LocalScope,'STOPPED_WITH_CLOSED_PRIVATE_EVIDENCE',true,true,false,undefined]);
  assert.deepEqual(prior.binding.budgets,j7LocalBudget,'J7_RETRY_BUDGET_DRIFT');

  const evidence=join(directory,firstRun+'-scene.jsonl');
  assert.equal(receipt.evidence,evidence);
  assert.equal(receipt.evidenceSHA,undefined,'J7_RETRY_LEGACY_RECEIPT_SHAPE');
  const rows=readJ6BEvidence(evidence,firstRun,evidenceSHA);
  assert.deepEqual(rows[0].data,{build:{sourceHead:prior.binding.sourceHead,...prior.binding.pinnedRuntime.worker},mode:'FORMAL'});
  assert.deepEqual(j7PendingWrites(rows),[],'J7_RETRY_PENDING_WRITES');
  const [usage,retirement]=rows.slice(-2);
  assert.equal(retirement.kind,'retirement');
  assert.ok(retirement.data.verified&&retirement.data.foundation.verified&&!retirement.data.removed&&retirement.data.errors.length===0,
    'J7_RETRY_UNVERIFIED_RETIREMENT');
  assert.ok(usage.kind==='usage'&&usage.data.fault===undefined,'J7_RETRY_PRIOR_BUDGET_FAULT');
  for(const phase of ['normal','reserve']){
    const elapsed=usage.data.usage.elapsedMs[phase];
    assert.ok(Number.isSafeInteger(elapsed)&&elapsed>=0&&elapsed<=j7LocalBudget.durationSeconds[phase]*1000,'J7_RETRY_PRIOR_DURATION');
    for(const [key,value] of Object.entries(usage.data.usage[phase])){
      assert.ok(Number.isSafeInteger(value)&&value>=0&&value<=j7LocalBudget[phase][key],'J7_RETRY_PRIOR_BUDGET');
    }
  }
  const closed=rows.findLast(row=>row.kind==='qualification').data.closed;
  assert.deepEqual(closed,{gatesClosed:true,grants:0,generations:0,scopes:0,contexts:0,executables:0,logins:0,
    historyGrants:0,sessions:0,refreshTokens:0,clients:0});
  const reconciliationPath=join(directory,'post-formal-reconciliation.json');
  const {proof,originalEvidenceSHA,databaseStopped}=privateJson(reconciliationPath,directory,reconciliationSHA);
  assert.equal(originalEvidenceSHA,evidenceSHA);
  assert.ok(databaseStopped&&proof.loopbackSocketOnly);
  assert.deepEqual([proof.run,proof.projectRevision,proof.projectReceipts,proof.authSessions,proof.refreshTokens],[firstRun,1,0,0,0]);
  const old=j5NativeTarget(firstRun);
  const info=lstatSync(old.root);
  assert.ok(info.isDirectory()&&info.uid===process.getuid()&&!(info.mode&0o077)&&realpathSync(old.root)===old.root);
  assert.ok(!existsSync(join(old.data,'postmaster.pid'))&&!existsSync(join(old.socket,'.s.PGSQL.'+old.postgresSocketPort)),
    'J7_RETRY_PRIOR_TARGET_ACTIVE');

  return {firstRun,authorityPath,authoritySHA,firstStop:'LEGACY_STOP_REASON_UNCLASSIFIED',
    claimSHA,receiptSHA,evidenceSHA,reconciliationSHA};
}
