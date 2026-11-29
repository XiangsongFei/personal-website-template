import assert from 'node:assert/strict';
import test from 'node:test';
import {createS49Budget,modeledJointBrowserHttp,planS49JointHttp,s49Budget} from '../scripts/s49/budget.mjs';

const businessHttp=s49Budget.totalProtectedHttp-s49Budget.closeAndOriginalKeyReserve;

test('tracks each protected transport and releases only read and close reserve after the window',()=>{
  let ms=1_800_000_000_000;
  const budget=createS49Budget({now:()=>ms});
  budget.http('auth','password','passwordLogins');
  budget.open(ms+20*60_000);
  budget.http('worker','file_upload','operationEntrances');
  budget.http('postgrest','prepare','workerPermits');
  budget.http('storage','create','storageCreates');
  for(let i=0;i<businessHttp-4;i++)budget.http('auth','user');
  assert.throws(()=>budget.http('auth','user'),/S49_BUDGET_EXHAUSTED totalProtectedHttp/);
  ms+=20*60_000;
  assert.throws(()=>budget.http('postgrest','original_key','originalKeyReads'),/S49_BUSINESS_WINDOW_ENDED/);
  budget.reconcile();
  assert.throws(()=>budget.http('storage','create','storageCreates'),/S49_PROTECTED_OPERATION_FROZEN storageCreates/);
  budget.http('postgrest','original_key','originalKeyReads');
  budget.close();
  budget.take('independentSqlObservations');
  assert.equal(budget.snapshot().used.totalProtectedHttp,businessHttp+1);
  assert.equal(budget.snapshot().used.storageCreates,1);
  assert.equal(budget.snapshot().used.originalKeyReads,1);
});

test('a rejected sub-budget admission leaves the aggregate counters unchanged',()=>{
  const budget=createS49Budget();
  for(let i=0;i<6;i++)budget.http('storage','create','storageCreates');
  const before=budget.snapshot();
  assert.throws(()=>budget.http('storage','create','storageCreates'),/S49_BUDGET_EXHAUSTED storageCreates/);
  assert.deepEqual(budget.snapshot(),before);
  assert.throws(()=>budget.http('worker','host/route'),/match/);
});

test('retains qualification and close headroom before admitting an optional file case',()=>{
  let ms=1_800_000_000_000;
  const budget=createS49Budget({now:()=>ms});
  const tail={totalProtectedHttp:28,operationEntrances:4,independentSqlObservations:4};
  assert.equal(budget.canFitBusiness(tail),false);
  budget.open(ms+20*60_000);
  for(let i=0;i<businessHttp-tail.totalProtectedHttp-21;i++)budget.http('auth','user');
  for(let i=0;i<s49Budget.operationEntrances-tail.operationEntrances-1;i++)budget.take('operationEntrances');
  assert.equal(budget.canFitBusiness({totalProtectedHttp:21,operationEntrances:1},tail),true);
  assert.equal(budget.canFitBusiness({totalProtectedHttp:22},tail),false);
  assert.equal(budget.canFitBusiness({operationEntrances:2},tail),false);
  ms+=20*60_000;
  assert.equal(budget.canFitBusiness(tail),false);
});

test('r08 cold start and measured browser chain fit while retaining the full close reserve',()=>{
  const input={browser:283,loginProtected:6,limit:420,reserve:60};
  assert.deepEqual(planS49JointHttp(input),{
    browser:283,loginProtected:6,startup:27,security:51,browserVariance:5,
    remaining:328,projected:355,spareBusinessHttp:5,
  });
  const excessive=planS49JointHttp({...input,browser:284});
  assert.ok(excessive.spareBusinessHttp<excessive.browserVariance);
  assert.throws(()=>planS49JointHttp({...input,loginProtected:284}));
});

test('completed joint rehearsals must account for every protected route category',()=>{
  const measured={workerHttp:85,auth:87,textRpc:32,assets:{catalog:18,content:15,upload:2,reference:3}};
  assert.equal(modeledJointBrowserHttp(measured,{complete:true}),283);
  const {content,...partial}=measured.assets;
  assert.ok(Number.isNaN(modeledJointBrowserHttp({...measured,assets:partial},{complete:true})));
  assert.equal(modeledJointBrowserHttp({...measured,assets:partial}),283-content*3);
  assert.ok(Number.isNaN(modeledJointBrowserHttp({...measured,assets:{...measured.assets,content:-1}},{complete:true})));
});
