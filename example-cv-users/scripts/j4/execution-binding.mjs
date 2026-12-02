import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {sha256} from '../j1-a/inputs.mjs';
import {verifyApproval} from '../shared/joint-local-candidate.mjs';
import {acceptancePlan} from '../j3-j4/plan.mjs';
import {j4RunPattern,verifyJ4RunInputs} from './run-inputs.mjs';

export const j4Scope='J4-PRIVATE-NATIVE-FILES-AND-BYTE-RESTORE';
export const j4Authorization='APPROVED_TO_START_ONE_LOCAL_REAL_J4';
export const j4Ports=Object.freeze({worker:19441,auth:19442,storage:19443,safari:19444,postgresSocket:55474});
export const j4Ready='PENDING_ONE_INDEPENDENT_APPROVAL';

export function j4Targets(run){
  assert.match(run,j4RunPattern,'J4_TARGET_RUN');
  function target(marker){
    const root='/private/tmp/ecv-'+marker;
    return {root,marker,postgresData:join(root,'pg'),unixSocketDirectory:join(root,'pgsock'),
      postgrestSocket:join(root,'rest.sock'),storageData:join(root,'objects'),host:'127.0.0.1',ports:j4Ports,pgTcpListen:false};
  }
  const root='/private/tmp/ecv-'+run+'-backup';
  return {source:target(run),restore:target(run+'-restore'),backup:{root,objects:join(root,'objects')}};
}

export function verifyFreshJ4Targets(targets){
  for(const target of Object.values(targets))assert.equal(existsSync(target.root),false,'J4_TARGET_ALREADY_EXISTS');
}

export function verifyJ4ExecutionApproval(candidate,approval){
  const {binding,bindingSHA,realRun}=candidate;
  assert.equal(realRun,'NOT_RUN','J4_CANDIDATE_ALREADY_CONSUMED');
  assert.equal(binding.version,1,'J4_CANDIDATE_VERSION');
  assert.equal(binding.profile,'J4','J4_CANDIDATE_PROFILE');
  assert.equal(binding.scope,j4Scope,'J4_CANDIDATE_SCOPE');
  assert.equal(binding.readiness,j4Ready,'J4_CANDIDATE_INSPECTION_ONLY');
  assert.equal(bindingSHA,sha256(JSON.stringify(binding)),'J4_CANDIDATE_SHA');
  verifyApproval(approval,{scope:j4Scope,bindingSHA,authorization:j4Authorization},j4RunPattern,['runInputsSHA']);
  assert.equal(approval.run,binding.run,'J4_APPROVAL_RUN');
  const runInputs=verifyJ4RunInputs(binding.runInputs,binding.run);
  assert.equal(approval.runInputsSHA,sha256(JSON.stringify(runInputs)),'J4_APPROVAL_RUN_INPUTS');
  assert.deepEqual(binding.authority.qualification.setupSiteKeys,runInputs.siteKeys,'J4_CANDIDATE_SITES');
  assert.equal(binding.authority.qualification.sourceRunId,runInputs.sourceRunId,'J4_CANDIDATE_SOURCE_UUID');
  assert.deepEqual(binding.targets,j4Targets(binding.run),'J4_CANDIDATE_TARGETS');
  assert.deepEqual(binding.scenario,acceptancePlan('J4'),'J4_CANDIDATE_BUDGET');
  return runInputs;
}
