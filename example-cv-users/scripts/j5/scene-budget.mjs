import assert from 'node:assert/strict';

const http=['worker','auth','binding','rpc','storage'];
export const j5SceneBudget=Object.freeze({
  durationSeconds:Object.freeze({normal:360,reserve:100}),
  normal:Object.freeze({
    http:600,worker:160,auth:110,binding:130,rpc:180,storage:44,browser:140,sql:260,
    keyReads:56,logins:3,grants:2,historyGrants:2,publicationGrants:1,shareGrants:1,generations:1,
    permits:4,nativeCreates:4,nativeReads:24,nativeWrites:100,safetyMutations:0,
  }),
  reserve:Object.freeze({
    http:90,worker:12,auth:18,binding:12,rpc:28,storage:8,browser:0,sql:70,
    keyReads:18,logins:0,grants:0,historyGrants:0,publicationGrants:0,shareGrants:0,generations:0,
    permits:0,nativeCreates:0,nativeReads:8,nativeWrites:0,safetyMutations:24,
  }),
});

export function createJ5SceneMeter({clock=()=>performance.now(),signal}={}){
  return createNativeSceneMeter(j5SceneBudget,http,'J5',clock,signal);
}

export function createNativeSceneMeter(budget,http,stage,clock=()=>performance.now(),signal){
  const usage={normal:{},reserve:{}};
  let phase='normal',start=clock(),normalElapsed;
  return {
    take(counts){
      if(phase==='normal')signal?.throwIfAborted();
      const elapsed=clock()-start;
      assert.ok(elapsed<=budget.durationSeconds[phase]*1000,stage+'_SCENE_TIME_'+phase);
      const limits=budget[phase];
      const used=usage[phase];
      const network=http.reduce((sum,layer)=>sum+(counts[layer]??0),0);
      for(const [key,value] of Object.entries(counts)){
        assert.ok(key!=='http'&&Object.hasOwn(limits,key)&&Number.isSafeInteger(value)&&value>0,stage+'_SCENE_COUNTER');
        assert.ok((used[key]??0)+value<=limits[key],stage+'_SCENE_LIMIT_'+phase+'_'+key);
      }
      assert.ok((used.http??0)+network<=limits.http,stage+'_SCENE_LIMIT_'+phase+'_http');
      for(const [key,value] of Object.entries(counts))used[key]=(used[key]??0)+value;
      used.http=(used.http??0)+network;
    },
    freeze(){
      if(phase==='reserve')return;
      normalElapsed=Math.round(clock()-start);
      phase='reserve';
      start=clock();
    },
    snapshot(){
      return {...structuredClone(usage),elapsedMs:{normal:normalElapsed??Math.round(clock()-start),
        reserve:phase==='reserve'?Math.round(clock()-start):0}};
    },
  };
}
