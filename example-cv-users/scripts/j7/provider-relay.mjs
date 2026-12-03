import assert from 'node:assert/strict';
import {realpathSync} from 'node:fs';
import {j5SceneBuild} from '../j5/scene-build.mjs';
import {sha256} from '../j1-a/inputs.mjs';
import {createJ7ProviderAdmission} from './provider-admission.mjs';
import {buildJ7ProviderCandidate,j7InputCountBody} from './provider-candidate.mjs';

const refusal=()=>new Response(null,{status:503,headers:{'Cache-Control':'no-store'}});

async function untilAborted(promise,signal){
  if(signal.aborted){
    void Promise.resolve(promise).catch(()=>{});
    throw signal.reason;
  }
  let onAbort;
  try{
    return await Promise.race([promise,new Promise((_,reject)=>{
      onAbort=()=>reject(signal.reason);
      signal.addEventListener('abort',onAbort,{once:true});
    })]);
  }finally{
    signal.removeEventListener('abort',onAbort);
  }
}

async function readBody(body,limit,signal){
  const reader=body?.getReader();
  assert.ok(reader,'J7_RELAY_BODY_REQUIRED');
  let length=0,text='';
  const decoder=new TextDecoder('utf-8',{fatal:true});
  try{
    for(;;){
      signal.throwIfAborted();
      const {value,done}=await untilAborted(reader.read(),signal);
      if(done)return text+decoder.decode();
      length+=value.byteLength;
      assert.ok(length<=limit,'J7_RELAY_BODY_LIMIT');
      text+=decoder.decode(value,{stream:true});
    }
  }finally{void reader.cancel().catch(()=>{});}
}

function workerResponse(reply,inputLimit){
  assert.ok(Number.isSafeInteger(reply.usage?.input_tokens)&&reply.usage.input_tokens<=inputLimit,'J7_RELAY_COUNT_DRIFT');
  assert.ok(Array.isArray(reply.output),'J7_RELAY_OUTPUT');
  const output=reply.output.map(item=>{
    if(item.type==='reasoning')return {type:'reasoning'};
    assert.equal(item.type,'message','J7_RELAY_OUTPUT_TYPE');
    assert.ok(Array.isArray(item.content),'J7_RELAY_CONTENT');
    return {type:'message',content:item.content.map(part=>{
      assert.ok(part.type==='output_text'&&typeof part.text==='string','J7_RELAY_CONTENT_TYPE');
      const body=JSON.parse(part.text);
      assert.ok(body&&typeof body==='object'&&!Array.isArray(body),'J7_RELAY_SUGGESTION');
      assert.deepEqual(Object.keys(body).sort(),['change_notes','facts_to_confirm','suggestion']);
      return {type:'output_text',text:part.text};
    })};
  });
  return {status:reply.status,model:reply.model,usage:{input_tokens:reply.usage.input_tokens,output_tokens:reply.usage.output_tokens},output};
}

export function inspectJ7ProviderRelay({workerDirectory,sourceHead,projectSHA}){
  assert.equal(realpathSync(workerDirectory),workerDirectory,'J7_RELAY_WORKER_DIRECTORY');
  assert.match(sourceHead,/^[a-f0-9]{40}$/,'J7_RELAY_SOURCE_HEAD');
  assert.match(projectSHA,/^[a-f0-9]{64}$/,'J7_RELAY_PROJECT_DIGEST');
  const {sha256:planSHA}=buildJ7ProviderCandidate();
  const binding={workerDirectory,sourceHead,projectSHA,planSHA,worker:j5SceneBuild(workerDirectory,sourceHead)};
  return {binding,bindingSHA:sha256(JSON.stringify(binding))};
}

// A host-side binding for the isolated evaluation Worker. It has no default
// exchange or credentials. The later formal entry must supply both the
// approved Project transport and an authorization check at each dispatch.
export function createJ7ProviderRelay({binding,bindingSHA,project,exchange,authorizeDispatch,record}){
  assert.deepEqual(inspectJ7ProviderRelay(binding),{binding,bindingSHA},'J7_RELAY_BINDING_DRIFT');
  const {planSHA,projectSHA}=binding;
  const {plan}=buildJ7ProviderCandidate();
  assert.ok(/^proj_[\w-]+$/.test(project??'')&&sha256(project)===projectSHA,'J7_RELAY_PROJECT');
  assert.ok(typeof exchange==='function'&&typeof authorizeDispatch==='function','J7_RELAY_HOST_REQUIRED');
  const admission=createJ7ProviderAdmission({planSHA,record});
  const controller=new AbortController();
  const {transport}=plan;
  let active=false,modelVerified=false,cursor=0;
  const freeze=()=>{
    admission.freeze();
    controller.abort();
  };
  const deadline=signal=>AbortSignal.any([controller.signal,AbortSignal.timeout(plan.limits.providerTimeoutMs),
    ...(signal?[signal]:[])]);
  async function dispatch({kind,caseId,url,method,body},signal,normalize){
    const requireAuthorization=()=>{
      signal.throwIfAborted();
      assert.equal(authorizeDispatch({bindingSHA,planSHA,projectSHA,kind,caseId}),true,'J7_RELAY_AUTHORIZATION');
    };
    requireAuthorization();
    const original=admission.begin({kind,caseId,url,method,body});
    let result,response;
    try{
      requireAuthorization();
      response=await untilAborted(exchange(new URL(url),{method,body,redirect:'error',signal,
        headers:{'OpenAI-Project':project,...(body===undefined?{}:{'Content-Type':'application/json'})}}),signal);
      assert.ok(response?.status===200&&response.redirected===false&&response.url===url,'J7_RELAY_PROVIDER_RESPONSE');
      const returnedProject=response.headers.get('openai-project');
      assert.ok(returnedProject===null||returnedProject===project,'J7_RELAY_PROVIDER_PROJECT');
      requireAuthorization();
      result=normalize(JSON.parse(await readBody(response.body,48_000,signal)));
      requireAuthorization();
    }catch(error){
      void response?.body?.cancel().catch(()=>{});
      original.finish();
      throw error;
    }
    assert.ok(original.finish({status:200,body:result}),'J7_RELAY_RECONCILIATION');
    return result;
  }
  return {
    async verifyModel(){
      assert.ok(!active&&!modelVerified&&!controller.signal.aborted,'J7_RELAY_MODEL_STATE');
      active=true;
      try{
        await dispatch({kind:'modelLookup',url:transport.modelEndpoint,method:'GET'},deadline(),
          reply=>({id:reply.id}));
        modelVerified=true;
      }catch(error){freeze();throw error;}
      finally{active=false;}
    },
    async fetch(request){
      const row=plan.cases[cursor];
      if(active||!modelVerified||!row||controller.signal.aborted||request.signal.aborted||
        request.url!==transport.localTarget||request.method!=='POST'||request.headers.has('authorization')||
        request.headers.has('cookie')||request.headers.get('content-type')!=='application/json')return refusal();
      const signal=deadline(request.signal);
      active=true;
      try{
        const body=await readBody(request.body,row.offlineEstimateWithFraming,signal);
        if(sha256(body)!==row.generationBodySha256)return refusal();
        const counted=await dispatch({kind:'inputCount',caseId:row.id,url:transport.countEndpoint,method:'POST',
          body:j7InputCountBody(body)},signal,reply=>{
          assert.equal(reply.object,'response.input_tokens','J7_RELAY_COUNT_TYPE');
          assert.ok(Number.isSafeInteger(reply.input_tokens)&&reply.input_tokens>0&&
            reply.input_tokens+plan.limits.framingReserve<=row.inputTokenLimit,'J7_RELAY_INPUT_LIMIT');
          return {input_tokens:reply.input_tokens};
        });
        const generated=await dispatch({kind:'generation',caseId:row.id,url:transport.createEndpoint,method:'POST',body},
          signal,reply=>workerResponse(reply,counted.input_tokens+plan.limits.framingReserve));
        cursor++;
        return Response.json(generated,{headers:{'Cache-Control':'no-store'}});
      }catch{freeze();return refusal();}
      finally{active=false;}
    },
    freeze,
    usage:()=>({...admission.usage(),completedCases:cursor,active}),
  };
}
