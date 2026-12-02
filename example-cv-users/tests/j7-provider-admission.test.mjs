import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {parseAiCommand,selectedAiInput} from '../lib/ai/contract.ts';
import {emptyFacts} from '../lib/ai/mock.ts';
import {serializeResponseRequest} from '../lib/ai/provider.ts';
import {buildJ7ProviderCandidate} from '../scripts/j7/provider-candidate.mjs';
import {createJ7ProviderAdmission} from '../scripts/j7/provider-admission.mjs';

const suite=JSON.parse(readFileSync(new URL('./fixtures/s412-eval-v3.json',import.meta.url)));

function wireBodies(plan,planned){
  const {mode,section,source,text,facts}=suite.cases.find(row=>row.id===planned.id);
  const command=parseAiCommand({mode,section,source,target:planned.target,binding:null,requestId:'00000000-0000-4000-8000-000000000001',
    ...(mode==='generate'?{facts:{...emptyFacts(),...facts}}:{text})});
  const generation=serializeResponseRequest(plan.model,selectedAiInput(command),planned.outputTokenLimit);
  const {model,instructions,input,text:format,reasoning}=JSON.parse(generation);
  return {generation,inputCount:JSON.stringify({model,instructions,input,text:format,reasoning})};
}

test('J7 reserves each fixed request before dispatch and limits exact body, role and sequence',t=>{
  const fetch=t.mock.method(globalThis,'fetch',()=>assert.fail('admission reached a provider'));
  const {plan,sha256}=buildJ7ProviderCandidate();
  const events=[];
  const admission=createJ7ProviderAdmission({planSHA:sha256,record:event=>events.push(event)});
  const modelRequest={kind:'modelLookup',url:plan.transport.modelEndpoint,method:'GET'};
  const model=admission.begin(modelRequest);
  assert.throws(()=>admission.begin(modelRequest),/J7_PROVIDER_ADMISSION_CLOSED/);
  assert.equal(model.finish({status:200,body:{id:plan.model}}),true);
  for(const planned of plan.cases){
    const {id:caseId}=planned;
    const bodies=wireBodies(plan,planned);
    const count={kind:'inputCount',caseId,url:plan.transport.countEndpoint,method:'POST',body:bodies.inputCount};
    const generate={kind:'generation',caseId,url:plan.transport.createEndpoint,method:'POST',body:bodies.generation};
    assert.throws(()=>admission.begin(generate),/J7_PROVIDER_CASE_ORDER/);
    assert.throws(()=>admission.begin({...count,body:bodies.inputCount+' '}),/J7_PROVIDER_BODY_DIGEST/);
    const charged=admission.begin(count);
    assert.equal(events.at(-1).state,'dispatching');
    assert.equal(charged.finish({status:200,body:{input_tokens:150}}),true);
    const created=admission.begin(generate);
    assert.equal(created.finish({status:200,body:{status:'completed',model:plan.model,usage:{input_tokens:157,output_tokens:110}}}),true);
    assert.throws(()=>created.finish(),/J7_PROVIDER_ORIGINAL_ALREADY_SETTLED/);
  }
  assert.deepEqual(admission.usage().counts,plan.maxRequests);
  assert.equal(admission.usage().reservedNanoUsd,plan.costs.totalReserveNanoUsd);
  assert.equal(fetch.mock.callCount(),0);
});

test('J7 leaves a timeout reserved and prevents subsequent requests',()=>{
  const {plan,sha256}=buildJ7ProviderCandidate();
  const events=[];
  const admission=createJ7ProviderAdmission({planSHA:sha256,record:event=>events.push(event)});
  const ready=admission.begin({kind:'modelLookup',url:plan.transport.modelEndpoint,method:'GET'});
  assert.equal(ready.finish({status:200,body:{id:plan.model}}),true);
  const planned=plan.cases[0], {inputCount}=wireBodies(plan,planned);
  const input={kind:'inputCount',caseId:planned.id,url:plan.transport.countEndpoint,method:'POST',body:inputCount};
  const unknown=admission.begin(input);
  assert.equal(unknown.finish(),false);
  assert.equal(events.at(-1).state,'UNKNOWN');
  assert.equal(admission.usage().reservedNanoUsd,planned.countReserveNanoUsd);
  assert.throws(()=>admission.begin(input),/J7_PROVIDER_ADMISSION_CLOSED/);
});
