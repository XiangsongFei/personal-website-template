import assert from 'node:assert/strict';
import {sha256} from '../j1-a/inputs.mjs';
import {buildJ7ProviderCandidate} from './provider-candidate.mjs';

function allowedTokens(value,max){
  return Number.isSafeInteger(value)&&value>=0&&value<=max;
}

// Local execution control only. The caller still needs independent project,
// credential and egress approval. This module never opens a transport.
export function createJ7ProviderAdmission({planSHA,record}){
  const {plan,sha256:expected}=buildJ7ProviderCandidate();
  assert.equal(planSHA,expected,'J7_PROVIDER_PLAN_DRIFT');
  assert.equal(typeof record,'function','J7_PROVIDER_RECORD');
  const cases=new Map(plan.cases.map(row=>[row.id,{...row,counted:false,generated:false}]));
  const used={modelLookup:0,inputCount:0,generation:0};
  let reserved=0,observed=0,active,modelVerified=false,frozen=false;
  const endpoint={modelLookup:plan.transport.modelEndpoint,inputCount:plan.transport.countEndpoint,
    generation:plan.transport.createEndpoint};
  const stop=()=>{frozen=true;};
  function finish(event,body,exact){
    const {kind,caseId}=event,row=cases.get(caseId),rates=plan.costs.ratesNanoUsdPerToken;
    let usage;
    if(exact&&kind==='modelLookup'&&body?.id===plan.model)modelVerified=true;
    else if(exact&&kind==='inputCount'&&allowedTokens(body?.input_tokens,row.offlineEstimateWithFraming)){
      row.counted=true;
      usage={input:body.input_tokens,output:0};
    }else if(exact&&kind==='generation'&&body?.status==='completed'&&
      (body.model===plan.model||new RegExp('^'+plan.model.replaceAll('.','\\.')+'-\\d{4}-\\d{2}-\\d{2}$').test(body.model))
      &&allowedTokens(body?.usage?.input_tokens,row.inputTokenLimit)
      &&allowedTokens(body?.usage?.output_tokens,row.outputTokenLimit)){
      row.generated=true;
      usage={input:body.usage.input_tokens,output:body.usage.output_tokens};
    }else{
      stop();
      record({...event,state:'UNKNOWN'});
      return false;
    }
    const cost=usage?usage.input*rates.cacheWriteInput+usage.output*rates.output:0;
    assert.ok(cost<=event.reserveNanoUsd,'J7_PROVIDER_USAGE_EXCEEDS_RESERVE');
    observed+=cost;
    record({...event,state:'verified',...(usage?{usage}:{}),observedCostUpperNanoUsd:cost});
    return true;
  }
  return {
    begin({kind,caseId=null,url,method,body}){
      assert.ok(!frozen&&!active,'J7_PROVIDER_ADMISSION_CLOSED');
      assert.ok(Object.hasOwn(endpoint,kind)&&endpoint[kind]===url,'J7_PROVIDER_ENDPOINT');
      assert.ok(used[kind]<plan.maxRequests[kind],'J7_PROVIDER_COUNT');
      const model=kind==='modelLookup',count=kind==='inputCount',row=cases.get(caseId);
      assert.equal(method,model?'GET':'POST','J7_PROVIDER_METHOD');
      if(model)assert.ok(caseId===null&&body===undefined,'J7_PROVIDER_MODEL_REQUEST');
      else{
        assert.ok(modelVerified&&row&&(count?!row.counted:row.counted&&!row.generated),'J7_PROVIDER_CASE_ORDER');
        assert.equal(typeof body,'string','J7_PROVIDER_BODY');
        assert.equal(sha256(body),count?row.countBodySha256:row.generationBodySha256,'J7_PROVIDER_BODY_DIGEST');
      }
      const reserveNanoUsd=model?0:count?row.countReserveNanoUsd:row.generationReserveNanoUsd;
      assert.ok(reserved+reserveNanoUsd<=plan.costs.maxUsdNano,'J7_PROVIDER_SPEND_LIMIT');
      const event={kind,caseId,reserveNanoUsd,attempt:used[kind]+1};
      used[kind]++;
      reserved+=reserveNanoUsd;
      active=event;
      try{record({...event,state:'dispatching'});}
      catch(error){stop();active=undefined;throw error;}
      return {
        finish({status,body}={}){
          assert.equal(active,event,'J7_PROVIDER_ORIGINAL_ALREADY_SETTLED');
          active=undefined;
          try{return finish(event,body,status===200);}
          catch(error){stop();throw error;}
        },
      };
    },
    freeze:stop,
    usage:()=>({counts:{...used},reservedNanoUsd:reserved,observedCostUpperNanoUsd:observed,
      inFlight:active?{kind:active.kind,caseId:active.caseId}:null,frozen}),
  };
}
