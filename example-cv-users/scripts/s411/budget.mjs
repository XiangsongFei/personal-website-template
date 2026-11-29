import {assertBudgetHeadroom} from '../s47/budget.mjs';

export const limits=Object.freeze({
  http:920,lookup:32,sql:100,ownerMutation:18,nativeMutation:18,save:6,nativeSave:6,
  login:6,refresh:6,grant:4,publicationGrant:6,generation:1,publicRead:48,browser:330,outbox:30,loopback:2,
});
export const reserves=Object.freeze({http:180,lookup:12,sql:30});

export const plannedPhases=Object.freeze({
  startup:{http:60,sql:22,login:2,grant:2,publicationGrant:2,generation:1},
  business:{http:138,lookup:6,sql:14,ownerMutation:12,nativeMutation:12,save:4,nativeSave:4},
  publicHistory:{http:48,publicRead:24,sql:8},
  browser:{http:330,browser:330,lookup:6,sql:4,ownerMutation:4,nativeMutation:4,login:2,save:2,nativeSave:2},
  security:{http:102,lookup:8,sql:14,ownerMutation:2,nativeMutation:2,login:2,refresh:6,grant:2,publicationGrant:4,publicRead:12},
  outbox:{http:40,sql:8,outbox:30,loopback:2},
});

const initial=()=>Object.fromEntries(Object.keys(limits).map(key=>[key,0]));
const regular=Object.fromEntries(Object.entries(limits).map(([key,value])=>[key,value-(reserves[key]??0)]));

export function preflightPublicationBudget(){
  const totals=initial();
  for(const phase of Object.values(plannedPhases)) for(const [key,count] of Object.entries(phase))totals[key]+=count;
  assertBudgetHeadroom(initial(),regular,totals,'S411_PLAN');
  return totals;
}

export function publicationBudget({clock=()=>performance.now(),windowMs=20*60_000}={}){
  const began=clock(),counts=initial(),byPhase={};
  function charge(phase,allocation){
    const recovery=phase==='reconcile'||phase==='cleanup';
    if(!recovery&&clock()-began>=windowMs)throw Error('S411_BUSINESS_WINDOW_EXPIRED');
    assertBudgetHeadroom(counts,recovery?limits:regular,allocation,'S411_REQUEST');
    const record=byPhase[phase]??=initial();
    for(const [key,value] of Object.entries(allocation)){
      counts[key]+=value;
      record[key]+=value;
    }
  }
  return {charge,evidence:()=>structuredClone({counts,byPhase})};
}
