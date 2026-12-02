import {createNativeSceneMeter} from '../j5/scene-budget.mjs';

const layers=['worker','auth','binding','rpc','storage','tls'];
export const j6bBudget=Object.freeze({
  durationSeconds:Object.freeze({normal:360,reserve:100}),
  normal:Object.freeze({http:440,sql:242,keyReads:24,worker:105,auth:45,binding:65,rpc:100,storage:32,tls:16,
    logins:4,grants:2,generations:1,historyGrants:2,publicationGrants:2,nativeWrites:54,releaseWrites:4,
    nativeCreates:1,nativeReads:24,permits:1,mediaLeases:8,deliveries:1,
    outboxClaim:4,outboxRead:3,outboxStart:2,outboxFinish:2,outboxFail:0,outboxUnknown:1,safetyMutations:0}),
  reserve:Object.freeze({http:100,sql:88,keyReads:12,worker:10,auth:18,binding:14,rpc:24,storage:8,tls:0,
    logins:0,grants:0,generations:0,historyGrants:0,publicationGrants:0,nativeWrites:0,releaseWrites:0,
    nativeCreates:0,nativeReads:8,permits:0,mediaLeases:0,deliveries:0,
    outboxClaim:0,outboxRead:3,outboxStart:0,outboxFinish:0,outboxFail:0,outboxUnknown:1,safetyMutations:16}),
});

export const j6cBudget=Object.freeze({
  durationSeconds:j6bBudget.durationSeconds,
  // Storage readiness polls and native byte reads both occupy the HTTP layer.
  // The native-read and object-write limits remain independently enforced.
  normal:Object.freeze({...j6bBudget.normal,sql:208,keyReads:16,worker:265,browser:160,storage:56,mediaLeases:0,deliveries:0,
    outboxClaim:0,outboxRead:0,outboxStart:0,outboxFinish:0,outboxUnknown:0,
    shareCreates:2,shareRevokes:1,shareGrants:1,shareLeases:9}),
  reserve:Object.freeze({...j6bBudget.reserve,sql:72,browser:0,outboxRead:0,outboxUnknown:0,
    shareCreates:0,shareRevokes:0,shareGrants:0,shareLeases:0}),
});

export function createJ6BSceneMeter({signal,budget=j6bBudget,stage='J6_B'}={}){
  const meter=createNativeSceneMeter(budget,layers,stage,undefined,signal);
  let fault;
  return {
    ...meter,
    take(counts){
      try{meter.take(counts);}
      catch(error){
        fault??=/^(?:J6_[BC]|J7)_SCENE_[a-zA-Z0-9_]+$/.test(error.message)?error.message:stage+'_SCENE_ABORT';
        throw error;
      }
    },
    fault:()=>fault,
  };
}
