import assert from 'node:assert/strict';
import {test} from 'node:test';
import {checkJointPlan,jointBudget,jointLimits,targetedRun} from '../scripts/s412/joint-budget.mjs';

test('native AI plan preserves all nested reserves, the 20 minute cutoff, and settlement ownership',()=>{
  const plan=checkJointPlan();
  assert.equal(plan.limits.http,560);
  assert.equal(plan.reserves.sql,24);
  assert.equal(plan.reserves.receiptHttp,10);
  let now=0;
  const meter=jointBudget({clock:()=>now});
  meter.open();
  meter.step('browser',{http:440,receiptHttp:10,receiptRpc:10,head:62,manual:1,suggest:1});
  assert.throws(()=>meter.step('browser',{http:1}));
  assert.throws(()=>meter.step('security',{receiptRpc:1}));
  assert.throws(()=>meter.assertFinish('unknown'));
  meter.whenReserved('known');meter.assertFinish('known');meter.removePending('known');
  now=1_200_000;
  assert.throws(()=>meter.step('security',{sql:1}),/WINDOW/);
  meter.step('reconcile',{http:120,receiptHttp:10,receiptRpc:10,head:6});
  assert.equal(meter.evidence().counts.http,jointLimits.http);
  assert.equal(meter.evidence().phases.browser.http,440);
  assert.equal(meter.evidence().phases.reconcile.http,120);
  assert.throws(()=>meter.step('cleanup',{manual:1,suggest:1}),/BUSINESS_FORBIDDEN/);
});

import {randomUUID} from 'node:crypto';
import {createJointScope} from '../scripts/s412/native-acceptance.mjs';

test('joint transport rehearsal traverses loaded gate, reserve, hold, replay, unknown and fail-closed paths',async()=>{
  const scope=createJointScope(),seen=[],native=[],marks=[];
  function mark(name){marks.push(name);}
  const dbRequest=async (name,{action,args},token)=>{
    assert.equal(name,'s412_ai_admission');
    assert.equal(token,'synthetic-session');
    native.push({action,id:args.requestId});
    if(native.length===1)return {status:503,value:{code:'PT503'}};
    if(action==='receipt')return {status:200,value:{requestId:args.requestId,state:'complete'}};
    return {status:200,value:action==='reserve'?{state:'reserved',permit:randomUUID()}:{state:'settled'},reusedSocket:true};
  };
  const options={dbRequest,trustedTokens:new Set(['synthetic-session']),stage:()=>'rehearsal',report:()=>seen.push(scope.calls.length)};
  const post=(action,args)=>{
    const request=new Request('https://users.ai-admission.example.invalid/rpc/s412_ai_admission',{method:'POST',
      headers:{authorization:'Bearer synthetic-session','content-type':'application/json'},body:JSON.stringify({action,args})});
    return scope.fromWorker(request,options);
  };
  await scope.closedProbe({a:{token:'synthetic-session'},dbRequest,stage:options.stage,mark});
  const key=randomUUID(),args={requestId:key,fingerprint:'1'.repeat(64)};
  const reserved=await (await post('reserve',args)).json();
  assert.equal(reserved.state,'reserved');
  const hold=scope.holdNextFinish(),finish=post('finish',{...args,permit:reserved.permit,units:0});
  assert.equal(await hold.arrived,key);
  scope.onRuntimeLog({message:JSON.stringify({event:'users_ai_mock_dispatch',requestId:key})});
  assert.equal(scope.count(key),1);
  assert.equal(native.length,2);
  hold.release();
  assert.equal((await (await finish).json()).state,'settled');
  assert.equal((await (await post('receipt',args)).json()).state,'complete');
  await assert.rejects(post('finish',args),/FINISH_WITHOUT_RESERVE/);

  const unresolved={...args,requestId:randomUUID()};
  await post('reserve',unresolved);
  scope.loseFinish(unresolved.requestId,'before');
  assert.equal((await post('finish',unresolved)).status,503);
  assert.ok(scope.meter.pending.has(unresolved.requestId));
  const lost={...args,requestId:randomUUID()};
  await post('reserve',lost);
  scope.loseFinish(lost.requestId,'after');
  assert.equal((await post('finish',lost)).status,503);
  assert.ok(!scope.meter.pending.has(lost.requestId));
  assert.equal((await (await post('receipt',lost)).json()).state,'complete');
  scope.denyBudget();
  const nativeCount=native.length;
  assert.equal((await post('reserve',{...args,requestId:randomUUID()})).status,503);
  assert.equal(native.length,nativeCount);
  assert.equal(scope.count(),1);
  assert.ok(seen.length>=8&&marks.length===1);
});


test('last two native gate probes fit original sub-budgets after consolidating observations',()=>{
  const budget=jointBudget();
  budget.step('tested-prefix',{http:332,sql:61,manual:8,automatic:22,suggest:30,reserve:25,finish:11,
    receiptHttp:5,receiptRpc:10,head:18,login:4,grant:4,aiGrant:4,generation:1,save:2,nativeSave:2});
  budget.step('session-and-emergency',{http:6,sql:2,automatic:2,suggest:2,reserve:2});
  assert.equal(budget.evidence().counts.sql,63);
  assert.equal(budget.evidence().counts.suggest,32);
  assert.throws(()=>budget.step('session-and-emergency',{manual:1,suggest:1}));
  budget.step('cleanup',{sql:3});
});

test('r02 preserves eight manual safety entries separately from ordinary traffic and shares its suggestion cap',()=>{
  const plan=checkJointPlan(targetedRun);
  assert.deepEqual(plan.reserves,{http:140,sql:32,head:12,receiptHttp:10,receiptRpc:10});
  assert.equal(plan.manualSecurityReserve,8);
  const budget=jointBudget({run:targetedRun});
  budget.step('ai-browser',{manual:10,automatic:14,suggest:24,sql:72,http:400,head:56});
  assert.throws(()=>budget.step('ai-browser',{manual:1,suggest:1}),/MANUAL_SECURITY_RESERVE/);
  assert.throws(()=>budget.step('ai-emergency',{sql:1}),/SQL|sql/);
  assert.throws(()=>budget.step('ai-emergency',{head:1}),/HEAD|head/);
  budget.step('ai-session',{manual:2,suggest:2,http:6});
  budget.step('ai-emergency',{manual:6,suggest:6,http:14});
  assert.throws(()=>budget.step('ai-emergency',{manual:1,suggest:1}),/S412_BUDGET/);
  budget.step('cleanup',{http:140,sql:32,head:12,receiptHttp:10,receiptRpc:10});
  assert.equal(budget.evidence().counts.suggest,32);
});
