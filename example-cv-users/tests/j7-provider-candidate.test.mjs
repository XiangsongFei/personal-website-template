import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {buildJ7ProviderCandidate} from '../scripts/j7/provider-candidate.mjs';

test('J7 binds four fixed synthetic cases and reconciles generation and token-count reserves offline',t=>{
  const fetch=t.mock.method(globalThis,'fetch',()=>assert.fail('offline plan contacted a provider'));
  const {sha256,plan}=buildJ7ProviderCandidate();
  assert.equal(fetch.mock.callCount(),0);
  assert.equal(sha256,createHash('sha256').update(JSON.stringify(plan)).digest('hex'));
  assert.deepEqual(buildJ7ProviderCandidate(),{sha256,plan});
  assert.equal(plan.state,'NOT_RUN');
  assert.equal(plan.approval,'required');
  assert.equal(plan.syntheticInputOnly,true);
  assert.equal(plan.model,'gpt-6.2-sol');
  assert.deepEqual(plan.maxRequests,{modelLookup:1,inputCount:4,generation:4});
  assert.deepEqual(plan.cases.map(({mode,source,target})=>[mode,source,target]),[
    ['refine','en','en'],['generate','en','en'],['translate','zh','en'],['translate','en','zh'],
  ]);
  const generation=plan.cases.reduce((sum,entry)=>sum+entry.generationReserveNanoUsd,0);
  const counting=plan.cases.reduce((sum,entry)=>sum+entry.countReserveNanoUsd,0);
  assert.equal(generation,231_000_000);
  assert.equal(plan.costs.generationReserveNanoUsd,generation);
  assert.equal(plan.costs.countReserveNanoUsd,counting);
  assert.equal(plan.costs.totalReserveNanoUsd,generation+counting);
  assert.ok(plan.costs.totalReserveNanoUsd<=300_000_000);
  assert.ok(plan.cases.every(entry=>entry.offlineEstimateWithFraming<=entry.inputTokenLimit&&
    entry.outputTokenLimit===1500&&/^[a-f0-9]{64}$/.test(entry.generationBodySha256)&&
    /^[a-f0-9]{64}$/.test(entry.countBodySha256)));
});

test('J7 plan entry cannot be used as a generation runner',()=>{
  const script=fileURLToPath(new URL('../scripts/j7/provider-candidate.mjs',import.meta.url));
  const run=spawnSync(process.execPath,[script,'--run'],{encoding:'utf8',timeout:5000,
    env:{PATH:'/usr/bin:/bin'}});
  assert.equal(run.status,1);
  assert.match(run.stderr,/J7_OFFLINE_CANDIDATE_ONLY/);
  assert.equal(run.stdout,'');
});
