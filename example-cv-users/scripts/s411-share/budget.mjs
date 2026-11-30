import assert from 'node:assert/strict';

export const limits=Object.freeze({
  totalProtectedHttp:1000,storageCreates:8,storageOwnerReadsAndVerifierReads:96,
  independentSqlObservations:160,originalKeyReads:40,passwordLogins:8,shortGrants:6,
  specialtyGrants:12,shareCreates:16,shareRevokes:16,generations:1,
  operationEntrances:20,workerPermits:6,recipientHttp:64,explicitProjectSaves:0,
});
export const reserve=Object.freeze({totalProtectedHttp:200,independentSqlObservations:40,originalKeyReads:12,recipientHttp:12});
export const businessMinutes=30;
const responseReserve=Object.freeze({totalProtectedHttp:150,independentSqlObservations:30,originalKeyReads:6,recipientHttp:12});

export function createShareBudget({now=Date.now,targeted=false,finalEvidence=false,responseOnly=false}={}){
  const headroom=responseOnly?responseReserve:reserve;
  const windowMinutes=responseOnly?20:businessMinutes;
  const cap=finalEvidence?{...limits,totalProtectedHttp:640,independentSqlObservations:104,originalKeyReads:22,
    storageCreates:1,storageOwnerReadsAndVerifierReads:24,passwordLogins:5,shortGrants:2,specialtyGrants:2,
    operationEntrances:2,workerPermits:1,shareCreates:2,shareRevokes:2,recipientHttp:34}:
    targeted?{...limits,storageCreates:2,workerPermits:2,operationEntrances:4,
    shareCreates:6,shareRevokes:6}:limits;
  const used=Object.fromEntries(Object.keys(limits).map(key=>[key,0]));
  const routes={};
  let phase='setup',deadline;
  function take(...categories){
    const batch={};
    for(const name of categories){
      assert.ok(Object.hasOwn(limits,name),'SHARE_UNCLASSIFIED_BUDGET '+name);
      batch[name]=(batch[name]??0)+1;
    }
    if(phase==='business'&&now()>=deadline)throw Error('SHARE_BUSINESS_WINDOW_ENDED');
    for(const [key,count] of Object.entries(batch)){
      const ordinary=phase==='setup'||phase==='business';
      assert.ok(ordinary||Object.hasOwn(headroom,key),'SHARE_WRITE_FROZEN '+key);
      assert.ok(used[key]+count<=cap[key]-(ordinary?headroom[key]??0:0),'SHARE_BUDGET_EXHAUSTED '+key);
    }
    for(const [key,count] of Object.entries(batch))used[key]+=count;
  }
  return {
    take,
    http(layer,route,...categories){
      assert.match(layer,/^(?:worker|auth|storage|postgrest)$/);
      assert.match(route,/^[a-z0-9_-]{1,55}$/);
      take('totalProtectedHttp',...categories);
      const key=layer+'/'+route;
      routes[key]=(routes[key]??0)+1;
    },
    open(ends){
      assert.equal(phase,'setup');
      assert.ok(Number.isSafeInteger(ends)&&ends>now()&&ends<=now()+windowMinutes*60_000);
      deadline=ends;
      phase='business';
    },
    reconcile(){
      assert.ok(phase==='setup'||phase==='business');
      phase='reconcile';
    },
    close(){phase='close';},
    snapshot:()=>({phase,used:{...used},routes:{...routes},limits:cap,reserve:headroom,businessMinutes:windowMinutes,cloudCostUsd:0}),
  };
}
