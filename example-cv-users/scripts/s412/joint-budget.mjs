import assert from 'node:assert/strict';
import {assertBudgetHeadroom} from '../s47/budget.mjs';

export const jointRun='s412-ai-joint-acceptance-r01';
export const targetedRun='s412-ai-joint-acceptance-r02';
export const jointLimits=Object.freeze({http:560,sql:88,manual:8,automatic:24,suggest:32,reserve:32,finish:32,
  receiptHttp:20,receiptRpc:20,head:68,login:4,grant:4,aiGrant:4,generation:1,save:2,nativeSave:2});
const reserves=Object.freeze({http:120,sql:24,receiptHttp:10,receiptRpc:10,head:6});
const targetedLimits=Object.freeze({...jointLimits,sql:104,manual:18,automatic:14,login:6,aiGrant:6});
const targetedReserves=Object.freeze({...reserves,http:140,sql:32,head:12});
export const jointPlan=Object.freeze({
  setup:{http:52,sql:16,login:2,grant:2,aiGrant:2,generation:1},
  browser:{http:220,sql:14,manual:2,automatic:10,suggest:12,reserve:12,finish:10,
    receiptHttp:2,receiptRpc:2,head:45,login:2,grant:2,aiGrant:2,save:2,nativeSave:2},
  security:{http:119,sql:33,manual:6,automatic:14,suggest:20,reserve:20,finish:15,receiptHttp:5,receiptRpc:8,head:14},
});
const initial=()=>Object.fromEntries(Object.keys(jointLimits).map(key=>[key,0]));
const targetPlan={
  setup:{http:60,sql:18,receiptRpc:1,login:2,grant:2,aiGrant:2,generation:1},
  'ai-browser':{http:160,sql:14,manual:2,automatic:1,suggest:3,reserve:3,finish:1,receiptHttp:2,receiptRpc:2,head:16},
  'ai-session':{http:18,sql:7,manual:2,suggest:2,reserve:2,finish:1,head:1},
  'ai-emergency':{http:72,sql:12,manual:4,automatic:1,suggest:5,reserve:5,finish:2,receiptHttp:3,receiptRpc:5,head:8},
};
function contract(run){
  assert.ok(run===jointRun||run===targetedRun);
  const targeted=run===targetedRun;
  const limits=targeted?targetedLimits:jointLimits, reserve=targeted?targetedReserves:reserves;
  const regular=Object.fromEntries(Object.entries(limits).map(([key,max])=>[key,max-(reserve[key]??0)]));
  return {targeted,limits,reserve,regular};
}
export function checkJointPlan(run=jointRun){
  const {targeted,limits,reserve,regular}=contract(run);
  const totals=initial();
  for(const phase of Object.values(targeted?targetPlan:jointPlan))for(const [key,n] of Object.entries(phase))totals[key]+=n;
  assert.equal(totals.suggest,totals.manual+totals.automatic);
  assertBudgetHeadroom(initial(),regular,totals,'S412_PLAN');
  return {totals,limits,reserves:reserve,...(targeted?{manualSecurityReserve:8,phases:targetPlan}:{})};
}

export function jointBudget({clock=()=>performance.now(),windowMs=1_200_000,run=jointRun}={}){
  const {targeted,limits,regular}=contract(run);
  const counts=initial(),phases={},pending=new Set();
  let opened;
  function step(phase,delta){
    const safety=phase==='cleanup'||phase==='reconcile';
    if(!safety&&opened!==undefined&&clock()-opened>=windowMs)throw Error('S412_WINDOW_EXPIRED');
    if(safety)assert.ok(!['suggest','reserve','manual','automatic','login','grant','aiGrant','save','nativeSave']
      .some(key=>delta[key]),'S412_RECOVERY_BUSINESS_FORBIDDEN');
    assert.equal(delta.suggest??0,(delta.manual??0)+(delta.automatic??0));
    assertBudgetHeadroom(counts,safety?limits:regular,delta,'S412_BUDGET');
    if(targeted&&!['ai-session','ai-emergency'].includes(phase)&&delta.manual){
      const ordinaryManual=Object.entries(phases).filter(([name])=>!['ai-session','ai-emergency'].includes(name))
        .reduce((sum,[,bucket])=>sum+bucket.manual,0);
      assert.ok(ordinaryManual+delta.manual<=limits.manual-8,'S412_MANUAL_SECURITY_RESERVE');
    }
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
