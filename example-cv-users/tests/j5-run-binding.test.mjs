import assert from 'node:assert/strict';
import {test} from 'node:test';
import {sha256} from '../scripts/j1-a/inputs.mjs';
import {j5SceneInputs} from '../scripts/j5/scene-inputs.mjs';
import {createJ5SceneMeter,j5SceneBudget} from '../scripts/j5/scene-budget.mjs';
import {verifyJ5ExecutionApproval} from '../scripts/j5/execution-binding.mjs';

test('J5 fixes synthetic file checksums and separates each run and original key',async()=>{
  const run='j5-0123456789abcdef';
  const first=await j5SceneInputs(run);
  assert.deepEqual(await j5SceneInputs(run),first);
  const second=await j5SceneInputs('j5-fedcba9876543210');
  assert.notEqual(first.workspaceRunId,first.sourceRunId);
  assert.notEqual(first.workspaceRunId,second.workspaceRunId);
  assert.equal(first.syntheticFiles.length,4);
  assert.equal(new Set(first.syntheticFiles.map(file=>file.uploadRequest)).size,4);
  assert.equal(new Set(first.syntheticFiles.filter(file=>file.kind.startsWith('pdf')).map(file=>file.sha256)).size,2);
});

test('J5 reserves cleanup separately and counts actual transport layers without double-counting browser requests',()=>{
  let elapsed=0;
  const controller=new AbortController();
  const meter=createJ5SceneMeter({clock:()=>elapsed,signal:controller.signal});
  meter.take({worker:3,browser:3,auth:2,binding:1,rpc:1});
  assert.equal(meter.snapshot().normal.http,7);
  assert.throws(()=>meter.take({nativeCreates:5}),/J5_SCENE_LIMIT_normal_nativeCreates/);
  assert.equal(meter.snapshot().normal.nativeCreates,undefined);
  elapsed=(j5SceneBudget.durationSeconds.normal+1)*1000;
  assert.throws(()=>meter.take({sql:1}),/J5_SCENE_TIME_normal/);
  controller.abort();
  meter.freeze();
  assert.throws(()=>meter.take({worker:1,browser:1}),/J5_SCENE_LIMIT_reserve_browser/);
  assert.throws(()=>meter.take({nativeWrites:1}),/J5_SCENE_LIMIT_reserve_nativeWrites/);
  meter.take({sql:1,keyReads:1});
  assert.deepEqual(meter.snapshot().reserve,{sql:1,keyReads:1,http:0});
});

test('J5 approval rejects candidate, input and worker drift before inspecting a live target',async()=>{
  const binding={scope:'J5-PUBLISHED-OWNER-NAMED-VERSION-PRIVATE-RESTORE',profile:'J5',version:1,
    ready:'PENDING_ONE_INDEPENDENT_APPROVAL',run:'j5-0123456789abcdef',inputs:{a:1},
    pinnedRuntime:{worker:{entry:'a'.repeat(64)}}};
  const candidate={binding,bindingSHA:sha256(JSON.stringify(binding)),realRun:'NOT_RUN'};
  const approval={authorization:'APPROVED_TO_START_ONE_LOCAL_REAL_J5',scope:binding.scope,run:binding.run,
    bindingSHA:candidate.bindingSHA,inputsSHA:sha256(JSON.stringify(binding.inputs)),workerSHA:'a'.repeat(64),
    expiresAt:new Date(Date.now()+60_000).toISOString()};
  await assert.rejects(verifyJ5ExecutionApproval({...candidate,realRun:'PASS'},approval),/J5_EXECUTION_CONSUMED/);
  await assert.rejects(verifyJ5ExecutionApproval(candidate,{...approval,inputsSHA:'b'.repeat(64)}),/J5_EXECUTION_APPROVAL_INPUTS/);
  await assert.rejects(verifyJ5ExecutionApproval(candidate,{...approval,workerSHA:'b'.repeat(64)}),/J5_EXECUTION_APPROVAL_WORKER/);
});
