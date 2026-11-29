import {assertBudgetHeadroom} from '../s47/budget.mjs';

export const limits=Object.freeze({
  http:920,lookup:32,sql:128,ownerMutation:12,nativeMutation:12,save:12,nativeSave:12,
  login:6,refresh:6,grant:4,qualification:8,publicationGrant:6,historyGrant:4,generation:1,
  publicRead:48,browser:480,outbox:30,outboxRead:8,outboxClaim:8,outboxStart:6,outboxFinish:4,
  outboxFail:2,outboxUnknown:2,loopback:2,
});
export const reserves=Object.freeze({http:180,lookup:12,sql:32});

export const plannedPhases=Object.freeze({
  startup:{http:40,sql:22,login:2,grant:2,publicationGrant:2,historyGrant:2,generation:1},
  business:{http:110,lookup:6,sql:14,ownerMutation:7,nativeMutation:7,save:10,nativeSave:10},
  publicHistory:{http:45,publicRead:24,sql:8},
  browser:{http:480,browser:480,lookup:6,sql:4,ownerMutation:4,nativeMutation:4,login:2,save:2,nativeSave:2},
  security:{http:40,lookup:8,sql:14,ownerMutation:1,nativeMutation:1,login:2,refresh:6,grant:2,
    publicationGrant:2,historyGrant:2,publicRead:12},
  outbox:{http:20,sql:33,outboxRead:8,outboxClaim:8,outboxStart:6,outboxFinish:4,outboxFail:2,outboxUnknown:2,loopback:2},
});

const initial=()=>Object.fromEntries(Object.keys(limits).map(key=>[key,0]));
const regular=Object.fromEntries(Object.entries(limits).map(([key,value])=>[key,value-(reserves[key]??0)]));
const outboxActions=['outboxRead','outboxClaim','outboxStart','outboxFinish','outboxFail','outboxUnknown'];

function allocationWithTotals(allocation){
  if(Object.hasOwn(allocation,'qualification')||Object.hasOwn(allocation,'outbox'))
    throw Error('S411_USE_SPECIFIC_BUDGET_COUNTER');
  return {...allocation,qualification:(allocation.publicationGrant??0)+(allocation.historyGrant??0),
    outbox:outboxActions.reduce((sum,key)=>sum+(allocation[key]??0),0)};
}

export function preflightPublicationBudget(){
  const totals=initial();
  for(const phase of Object.values(plannedPhases))
    for(const [key,count] of Object.entries(allocationWithTotals(phase)))totals[key]+=count;
  assertBudgetHeadroom(initial(),regular,totals,'S411_PLAN');
  return totals;
}

export function publicationBudget({clock=()=>performance.now(),windowMs=20*60_000}={}){
  const began=clock(),counts=initial(),byPhase={};
  function charge(phase,allocation){
    const recovery=phase==='reconcile'||phase==='cleanup';
    if(!recovery&&clock()-began>=windowMs)throw Error('S411_BUSINESS_WINDOW_EXPIRED');
    const amount=allocationWithTotals(allocation);
    assertBudgetHeadroom(counts,recovery?limits:regular,amount,'S411_REQUEST');
    const record=byPhase[phase]??=initial();
    for(const [key,value] of Object.entries(amount)){
      counts[key]+=value;
      record[key]+=value;
    }
  }
  return {charge,evidence:()=>structuredClone({counts,byPhase})};
}
