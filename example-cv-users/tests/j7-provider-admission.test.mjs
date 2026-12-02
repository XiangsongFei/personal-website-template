import assert from 'node:assert/strict';
import {j7PendingWrites} from '../scripts/j6/media-scene-evidence.mjs';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {parseAiCommand,selectedAiInput} from '../lib/ai/contract.ts';
import {emptyFacts} from '../lib/ai/mock.ts';
import {serializeResponseRequest} from '../lib/ai/provider.ts';
import {buildJ7ProviderCandidate} from '../scripts/j7/provider-candidate.mjs';
import {createJ7ProviderAdmission} from '../scripts/j7/provider-admission.mjs';
import {createJ7ProviderRehearsal} from '../scripts/j7/provider-rehearsal.mjs';
import {workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';
import {aiFixture} from './fixtures/ai-assistant.mjs';
import {TEST_PASSWORD} from './auth-fixture.mjs';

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

test('J7 local Worker submits each exact planned body through the provider rehearsal once',async t=>{
  const network=t.mock.method(globalThis,'fetch',()=>assert.fail('rehearsal reached an external provider'));
  const {plan,sha256}=buildJ7ProviderCandidate();
  const events=[];
  const rehearsal=createJ7ProviderRehearsal({planSHA:sha256,record:event=>events.push(event)});
  const origin='https://localhost:8795';
  const app=await aiFixture({origin,providerRehearsal:rehearsal.fetch});
  t.after(()=>app.mf.dispose());
  const send=(path,options)=>app.mf.dispatchFetch(origin+path,options);
  const login=await send('/api/account/login',{method:'POST',headers:{origin,'content-type':'application/json'},
    body:JSON.stringify({email:'user-a@example.invalid',password:TEST_PASSWORD})});
  assert.equal(login.status,200);
  const cookie=login.headers.getSetCookie().map(value=>value.split(';',1)[0]).join('; ');
  const head=await send('/dashboard/ai',{method:'HEAD',headers:{cookie}});
  const scope=head.headers.get(workspaceScopeHeader);
  assert.match(scope,/^[a-f0-9]{64}$/);
  const submit=body=>send('/api/ai/suggest',{method:'POST',headers:{origin,cookie,[workspaceScopeHeader]:scope,
    'content-type':'application/json'},body:JSON.stringify(body)});
  for(const {id,mode,section,source,target} of plan.cases){
    const {text,facts}=suite.cases.find(row=>row.id===id);
    const command={mode,section,source,target,binding:null,requestId:randomUUID(),
      ...(mode==='generate'?{facts:{...emptyFacts(),...facts}}:{text})};
    const response=await submit(command);
    assert.equal(response.status,200,await response.clone().text());
    const result=await response.json();
    assert.deepEqual([result.state,result.synthetic,result.requestId],['ready',true,command.requestId]);
    assert.equal((await submit(command)).status,409);
  }
  assert.deepEqual(rehearsal.usage().counts,plan.maxRequests);
  assert.deepEqual(events.filter(event=>event.kind==='generation'&&event.state==='verified').map(event=>event.caseId),
    plan.cases.map(row=>row.id));
  assert.equal(network.mock.callCount(),0);
});


test('J7 retains an unsettled reserve when its finish call is rejected',()=>{
  const requestId='00000000-0000-4000-8000-000000000001';
  const row=(action,state,extra={})=>({kind:'workspace',data:{rpc:{requestId,action,state,...extra}}});
  const reserve=[row('reserve','dispatching'),row('reserve','observed',{http:200,result:'reserved'})];
  for(const http of [403,409,503]){
    assert.deepEqual(j7PendingWrites([...reserve,row('finish','dispatching'),row('finish','observed',{http})]),[requestId]);
  }
  assert.deepEqual(j7PendingWrites([...reserve,row('finish','observed',{http:200,result:'settled'})]),[]);
  assert.deepEqual(j7PendingWrites([row('reserve','observed',{http:403})]),[]);
});
