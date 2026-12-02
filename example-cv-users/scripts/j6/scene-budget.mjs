import {createNativeSceneMeter} from '../j5/scene-budget.mjs';

export const j6Budget=Object.freeze({
  durationSeconds:Object.freeze({normal:360,reserve:100}),
  normal:Object.freeze({http:430,worker:125,auth:60,binding:80,rpc:115,storage:20,tls:14,browser:100,
    sql:225,keyReads:52,logins:3,grants:2,historyGrants:2,publicationGrants:2,generations:1,nativeWrites:24,releaseWrites:8,safetyMutations:0}),
  reserve:Object.freeze({http:40,worker:0,auth:10,binding:6,rpc:10,storage:0,tls:0,browser:0,
    sql:58,keyReads:8,logins:0,grants:0,historyGrants:0,publicationGrants:0,generations:0,nativeWrites:0,releaseWrites:0,safetyMutations:6}),
});

export function createJ6Meter({clock,signal}={}){
  return createNativeSceneMeter(j6Budget,['worker','auth','binding','rpc','storage','tls'],'J6_A',clock,signal);
}
