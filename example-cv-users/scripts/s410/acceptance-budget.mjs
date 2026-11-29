import {assertBudgetHeadroom} from '../s47/budget.mjs';

export const remainingHistoryLimits = Object.freeze({
  textHTTP:800,lookups:24,sqlObservation:96,workerSaves:8,nativeSaves:8,allSaveEntrances:16,
  passwordLogins:6,grants:4,historyGrants:6,generations:1,
  rpcHTTP:300,authHTTP:240,refreshes:0,browserHTTP:200,browserStaticHTTP:400,securityHTTP:120,
});

export const historyReserves = Object.freeze({textHTTP:150,lookups:8,sqlObservation:24});
export const historyPlan = Object.freeze({
  startup:{textHTTP:75,lookups:3,sqlObservation:24,rpcHTTP:18,authHTTP:34,passwordLogins:2,grants:2,generations:1},
  fixturesAndComparison:{textHTTP:140,lookups:4,sqlObservation:18,rpcHTTP:52,authHTTP:50,workerSaves:5,nativeSaves:5,allSaveEntrances:10,historyGrants:2},
  browser:{textHTTP:170,rpcHTTP:60,authHTTP:55,browserHTTP:90,browserStaticHTTP:220,sqlObservation:2},
  security:{textHTTP:100,sqlObservation:26,rpcHTTP:48,authHTTP:32,securityHTTP:100,workerSaves:1,nativeSaves:1,allSaveEntrances:2},
});

export function checkHistoryPlan() {
  const counts = Object.fromEntries(Object.keys(remainingHistoryLimits).map(key=>[key,0]));
  const planned = {};
  for(const phase of Object.values(historyPlan)) for(const [key,value] of Object.entries(phase))
    planned[key]=(planned[key]??0)+value;
  if(planned.textHTTP>500)throw Error('HISTORY_BUSINESS_PLAN_EXCEEDS_500');
  for(const [key,value] of Object.entries(historyReserves))planned[key]=(planned[key]??0)+value;
  assertBudgetHeadroom(counts,remainingHistoryLimits,planned,'HISTORY_PREFLIGHT');
  return planned;
}

export function chargeHistory(counts, stage, allocation) {
  const adjusted = {...allocation};
  if(stage.startsWith('S4.10-authorization')||stage.startsWith('S4.10-history-only'))
    if(adjusted.textHTTP)adjusted.securityHTTP=(adjusted.securityHTTP??0)+adjusted.textHTTP;
  const recovery = stage==='cleanup'||stage==='history-reconciliation';
  const ceiling = recovery?remainingHistoryLimits:
    {...remainingHistoryLimits,...Object.fromEntries(Object.entries(historyReserves).map(([key,value])=>[key,remainingHistoryLimits[key]-value]))};
  assertBudgetHeadroom(counts,ceiling,adjusted,'HISTORY_REQUEST');
  for(const [key,value] of Object.entries(adjusted))counts[key]+=value;
}
