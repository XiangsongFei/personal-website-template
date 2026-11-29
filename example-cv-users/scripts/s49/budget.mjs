import assert from 'node:assert/strict';

const run=process.env.S49_ACCEPTANCE_RUN??'';
const expanded=/^r0[78]$/.test(run);
const final=/^r(?:09|10)$/.test(run);
const joint=run==='r08'||final;
export const s49Budget=Object.freeze({
  businessMinutes:20,
  totalProtectedHttp:final?600:expanded?420:240, closeAndOriginalKeyReserve:final?100:expanded?60:40,
  operationEntrances:final?24:expanded?18:14, storageCreates:6, storageOwnerReadsAndVerifierReads:final?64:expanded?48:32,
  originalKeyReads:final?24:expanded?16:12, independentSqlObservations:final?48:expanded?36:28, passwordLogins:4,
  shortGrants:4, workerPermits:6, generations:1, cloudCostUsd:0,
  ...(joint?{explicitProjectSaves:4}:{}),
});

const limits=Object.fromEntries(Object.entries(s49Budget).filter(([key])=>
  !['businessMinutes','closeAndOriginalKeyReserve','cloudCostUsd'].includes(key)));
const reserve={totalProtectedHttp:s49Budget.closeAndOriginalKeyReserve,originalKeyReads:4,
  independentSqlObservations:joint?8:6};
const phases=['setup','business','reconcile','close'];

export function modeledJointBrowserHttp({workerHttp,auth,textRpc,assets},{complete=false}={}){
  const counts=[workerHttp,auth,textRpc];
  for(const route of ['catalog','content','upload','reference'])
    if(complete||Object.hasOwn(assets,route))counts.push(assets[route]);
  if(!counts.every(count=>Number.isSafeInteger(count)&&count>=0))return NaN;
  // Catalog uses one RPC. Content uses admission, versioned GET and
  // post-read qualification. An upload uses its bound native workflow.
  return workerHttp+auth+textRpc+(assets.catalog??0)+(assets.content??0)*3+
    (assets.upload??0)*5+(assets.reference??0)*2;
}

export function planS49JointHttp({browser,loginProtected,limit=s49Budget.totalProtectedHttp,
  reserve=s49Budget.closeAndOriginalKeyReserve}){
  for(const value of [browser,loginProtected,limit,reserve])assert.ok(Number.isSafeInteger(value)&&value>=0);
  assert.ok(loginProtected<=browser);
  // The formal cold start includes both Owner credentials, the Worker
  // credential, their qualification RPCs, scope reads, and the closed probe.
  const startup=27;
  const security=51;
  // One additional image load was observed between identical rehearsals.
  const browserVariance=5;
  const remaining=browser-loginProtected+security;
  const projected=startup+remaining;
  return {browser,loginProtected,startup,security,browserVariance,remaining,projected,
    spareBusinessHttp:limit-reserve-projected};
}

export function createS49Budget({now=Date.now}={}){
  const used=Object.fromEntries(Object.keys(limits).map(key=>[key,0]));
  const routes={};
  let phase='setup';
  let deadline;
  function takeBatch(categories){
    const changes=new Map();
    for(const key of categories){
      if(!Object.hasOwn(limits,key))throw Error('S49_UNCLASSIFIED_BUDGET '+key);
      changes.set(key,(changes.get(key)??0)+1);
    }
    if(phase==='business'&&now()>=deadline)throw Error('S49_BUSINESS_WINDOW_ENDED');
    for(const [name,amount] of changes){
      if((phase==='reconcile'||phase==='close')&&!Object.hasOwn(reserve,name))
        throw Error('S49_PROTECTED_OPERATION_FROZEN '+name);
      const maximum=limits[name]-(['setup','business'].includes(phase)?reserve[name]??0:0);
      if(used[name]+amount>maximum)throw Error('S49_BUDGET_EXHAUSTED '+name);
    }
    for(const [name,amount] of changes)used[name]+=amount;
  }
  return {
    canFitBusiness(...groups){
      if(phase!=='business'||now()>=deadline)return false;
      return Object.entries(limits).every(([key,maximum])=>{
        const needed=groups.reduce((sum,group)=>sum+(group[key]??0),0);
        return used[key]+needed<=maximum-(reserve[key]??0);
      });
    },
    take:(...categories)=>takeBatch(categories),
    http(layer,route,...categories){
      assert.match(layer,/^(worker|auth|postgrest|storage)$/);
      assert.match(route,/^[a-z0-9_-]{1,55}$/);
      takeBatch(['totalProtectedHttp',...categories]);
      const label=layer+'/'+route;
      routes[label]=(routes[label]??0)+1;
    },
    open(wallDeadline){
      assert.equal(phase,'setup');
      assert.ok(Number.isSafeInteger(wallDeadline)&&now()<wallDeadline&&wallDeadline<=now()+20*60_000);
      deadline=wallDeadline;
      phase='business';
    },
    reconcile(){
      assert.ok(phase==='setup'||phase==='business');
      phase='reconcile';
    },
    close(){
      assert.ok(phases.includes(phase));
      phase='close';
    },
    snapshot:()=>({phase,used:{...used},routes:{...routes},limits:s49Budget}),
  };
}
