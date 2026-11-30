import assert from 'node:assert/strict';
import {assertBudgetHeadroom} from '../s47/budget.mjs';

export const jointRun='s412-ai-joint-acceptance-r01';
export const jointLimits=Object.freeze({http:560,sql:88,manual:8,automatic:24,suggest:32,reserve:32,finish:32,
  receiptHttp:20,receiptRpc:20,head:68,login:4,grant:4,aiGrant:4,generation:1,save:2,nativeSave:2});
const reserves=Object.freeze({http:120,sql:24,receiptHttp:10,receiptRpc:10,head:6});
const regular=Object.fromEntries(Object.entries(jointLimits).map(([key,max])=>[key,max-(reserves[key]??0)]));
export const jointPlan=Object.freeze({
  setup:{http:52,sql:16,login:2,grant:2,aiGrant:2,generation:1},
  browser:{http:198,sql:14,manual:2,automatic:10,suggest:12,reserve:12,finish:10,
    receiptHttp:2,receiptRpc:2,head:45,login:2,grant:2,aiGrant:2,save:2,nativeSave:2},
  security:{http:119,sql:20,manual:6,automatic:14,suggest:20,reserve:20,finish:15,receiptHttp:5,receiptRpc:8,head:14},
});
const initial=()=>Object.fromEntries(Object.keys(jointLimits).map(key=>[key,0]));
export function checkJointPlan(){
  const totals=initial();
  for(const phase of Object.values(jointPlan))for(const [key,n] of Object.entries(phase))totals[key]+=n;
  assert.equal(totals.suggest,totals.manual+totals.automatic);
  assertBudgetHeadroom(initial(),regular,totals,'S412_PLAN');
  return {totals,limits:jointLimits,reserves};
}

export function jointBudget({clock=()=>performance.now(),windowMs=1_200_000}={}){
  const counts=initial(),phases={},pending=new Set();
  let opened;
  function step(phase,delta){
    const safety=phase==='cleanup'||phase==='reconcile';
    if(!safety&&opened!==undefined&&clock()-opened>=windowMs)throw Error('S412_WINDOW_EXPIRED');
    if(safety)assert.ok(!['suggest','reserve','manual','automatic','login','grant','aiGrant','save','nativeSave']
      .some(key=>delta[key]),'S412_RECOVERY_BUSINESS_FORBIDDEN');
    assert.equal(delta.suggest??0,(delta.manual??0)+(delta.automatic??0));
    assertBudgetHeadroom(counts,safety?jointLimits:regular,delta,'S412_BUDGET');
    const current=phases[phase]??=initial();
    for(const [key,value] of Object.entries(delta)){counts[key]+=value;current[key]+=value;}
  }
  return {
    open(){assert.equal(opened,undefined);opened=clock();},step,
    pending,
    whenReserved(requestId){assert.ok(!pending.has(requestId));pending.add(requestId);},
    assertFinish(requestId){assert.ok(pending.has(requestId),'S412_FINISH_WITHOUT_RESERVE');},
    removePending(requestId){pending.delete(requestId);},
    evidence:()=>structuredClone({counts,phases,businessWindowMs:windowMs}),
  };
}
