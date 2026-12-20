import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,realpathSync} from 'node:fs';
import {test} from 'node:test';
import {parseAiCommand,selectedAiInput} from '../lib/ai/contract.ts';
import {emptyFacts} from '../lib/ai/mock.ts';
import {serializeResponseRequest} from '../lib/ai/provider.ts';
import {workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';
import {sha256} from '../scripts/j1-a/inputs.mjs';
import {buildJ7ProviderCandidate} from '../scripts/j7/provider-candidate.mjs';
import {createJ7ProviderRelay,inspectJ7ProviderRelay} from '../scripts/j7/provider-relay.mjs';
import {TEST_PASSWORD} from './auth-fixture.mjs';
import {aiFixture} from './fixtures/ai-assistant.mjs';

const {plan}=buildJ7ProviderCandidate();
const project='proj_synthetic_j7_fixture',projectSHA=sha256(project);
const bound=inspectJ7ProviderRelay({workerDirectory:realpathSync('dist'),sourceHead:'1'.repeat(40),projectSHA});
const suite=JSON.parse(readFileSync(new URL('./fixtures/s412-eval-v3.json',import.meta.url)));
const commandFor=({id,mode,section,source,target})=>{
  const {text,facts}=suite.cases.find(row=>row.id===id);
  return {mode,section,source,target,requestId:randomUUID(),binding:null,
    ...(mode==='generate'?{facts:{...emptyFacts(),...facts}}:{text})};
};
const bodyFor=row=>serializeResponseRequest(plan.model,selectedAiInput(parseAiCommand(commandFor(row))),row.outputTokenLimit);
const request=(row,body=bodyFor(row))=>new Request(plan.transport.localTarget,
  {method:'POST',headers:{'Content-Type':'application/json'},body});
function response(url,value,projectHeader=project){
  const reply=Response.json(value,{headers:{'OpenAI-Project':projectHeader}});
  Object.defineProperty(reply,'url',{value:url.href});
  return reply;
}
const normalReply=()=>({id:'internal-provider-id',status:'completed',model:plan.model,
  usage:{input_tokens:546,output_tokens:71},output:[{type:'message',content:[{type:'output_text',
    text:JSON.stringify({suggestion:'',change_notes:[],facts_to_confirm:['Synthetic relay fixture.']})}]}]});

test('isolated Worker serializes four approved bodies, relay counts and generates, and Worker settles each original',async t=>{
  const ambient=t.mock.method(globalThis,'fetch',()=>assert.fail('ambient network access'));
  const journal=[],outbound=[];
  const relay=createJ7ProviderRelay({...bound,project,authorizeDispatch:()=>true,
    record:event=>journal.push(event),
    async exchange(url,init){
      const event=journal.at(-1);
      assert.equal(event.state,'dispatching');
      outbound.push({kind:event.kind,caseId:event.caseId,url:url.href});
      assert.equal(init.redirect,'error');
      assert.equal(init.headers['OpenAI-Project'],project);
      assert.deepEqual(Object.keys(init.headers).sort(),event.kind==='modelLookup'?['OpenAI-Project']:['Content-Type','OpenAI-Project']);
      if(event.kind==='modelLookup'){
        assert.equal(init.method,'GET');
        assert.equal(init.body,undefined);
        return response(url,{id:plan.model});
      }
      const row=plan.cases.find(item=>item.id===event.caseId);
      assert.equal(init.method,'POST');
      assert.equal(sha256(init.body),event.kind==='inputCount'?row.countBodySha256:row.generationBodySha256);
      return response(url,event.kind==='inputCount'?{object:'response.input_tokens',input_tokens:512}:normalReply());
    }});
  const origin='https://localhost:8795',app=await aiFixture({origin,artifact:bound.binding.workerDirectory,providerRehearsal:relay.fetch});
  t.after(async()=>{relay.freeze();await app.mf.dispose();});
  assert.equal((await relay.fetch(request(plan.cases[0]))).status,503);
  await relay.verifyModel();
  const login=await app.mf.dispatchFetch(origin+'/api/account/login',{method:'POST',headers:{origin,'content-type':'application/json'},
    body:JSON.stringify({email:'user-a@example.invalid',password:TEST_PASSWORD})});
  assert.equal(login.status,200);
  const cookie=login.headers.getSetCookie().map(item=>item.split(';',1)[0]).join('; ');
  const head=await app.mf.dispatchFetch(origin+'/dashboard/ai',{method:'HEAD',headers:{cookie}});
  const scope=head.headers.get(workspaceScopeHeader);
  assert.match(scope,/^[a-f0-9]{64}$/);
  const send=body=>app.mf.dispatchFetch(origin+'/api/ai/suggest',{method:'POST',
    headers:{origin,cookie,[workspaceScopeHeader]:scope,'content-type':'application/json'},body:JSON.stringify(body)});
  for(const row of plan.cases){
    const command=commandFor(row),reply=await send(command),value=await reply.json();
    assert.deepEqual([reply.status,value.state,value.synthetic,value.requestId],[200,'ready',true,command.requestId]);
    assert.equal(JSON.stringify(value).includes('internal-provider-id'),false);
    assert.equal((await send(command)).status,409);
  }
  assert.equal([...app.receipts.values()].filter(row=>row.state==='complete'&&row.units===617).length,4);
  assert.deepEqual(relay.usage().counts,plan.maxRequests);
  assert.equal(relay.usage().reservedNanoUsd,plan.costs.totalReserveNanoUsd);
  assert.equal(relay.usage().completedCases,4);
  assert.equal(outbound.length,9);
  assert.equal(ambient.mock.callCount(),0);
});

test('relay refuses drift before dispatch and freezes if authorization is lost between counting and generation',async ()=>{
  let authorized=true;
  const calls=[],journal=[];
  const relay=createJ7ProviderRelay({...bound,project,
    authorizeDispatch:({kind})=>authorized&&kind!=='generation',record:event=>journal.push(event),
    async exchange(url){
      calls.push(url.href);
      return response(url,calls.length===1?{id:plan.model}:{object:'response.input_tokens',input_tokens:512});
    }});
  await relay.verifyModel();
  const original=bodyFor(plan.cases[0]);
  const altered=original.replace('"store":false','"store":true ');
  assert.notEqual(altered,original);
  assert.equal(Buffer.byteLength(altered),Buffer.byteLength(original));
  assert.equal((await relay.fetch(request(plan.cases[0],altered))).status,503);
  assert.equal(calls.length,1);
  assert.equal(relay.usage().frozen,false);
  assert.equal((await relay.fetch(request(plan.cases[0]))).status,503);
  authorized=false;
  assert.equal((await relay.fetch(request(plan.cases[0]))).status,503);
  assert.deepEqual(relay.usage().counts,{modelLookup:1,inputCount:1,generation:0});
  assert.ok(relay.usage().frozen);
  assert.deepEqual(journal.map(row=>row.state),['dispatching','verified','dispatching','verified']);
});

test('oversized out-of-order body freezes the relay before input counting or generation',async()=>{
  const calls=[];
  const relay=createJ7ProviderRelay({...bound,project,authorizeDispatch:()=>true,record:()=>{},
    async exchange(url){calls.push(url.href);return response(url,{id:plan.model});}});
  await relay.verifyModel();
  assert.ok(Buffer.byteLength(bodyFor(plan.cases[1]))>plan.cases[0].offlineEstimateWithFraming);
  assert.equal((await relay.fetch(request(plan.cases[1]))).status,503);
  assert.equal(relay.usage().frozen,true);
  assert.equal((await relay.fetch(request(plan.cases[0]))).status,503);
  assert.deepEqual(relay.usage().counts,{modelLookup:1,inputCount:0,generation:0});
  assert.equal(calls.length,1);
});

test('relay requires the bound source, project and complete Worker artifact digest',()=>{
  assert.throws(()=>createJ7ProviderRelay({...bound,bindingSHA:'0'.repeat(64),project}),/J7_RELAY_BINDING_DRIFT/);
  const binding={...bound.binding,worker:{...bound.binding.worker,sha256:'0'.repeat(64)}};
  assert.throws(()=>createJ7ProviderRelay({binding,bindingSHA:sha256(JSON.stringify(binding)),project}),/J7_RELAY_BINDING_DRIFT/);
  assert.throws(()=>createJ7ProviderRelay({...bound,project:'proj_other'}),/J7_RELAY_PROJECT/);
});

test('wrong project, actual deadline and revoked generation retain reserves without redispatch',async t=>{
  for(const fault of ['wrongProject','timeout','revokedAfterHeaders','revokedDuringBody'])await t.test(fault,async sub=>{
    let calls=0,authorized=true,deliverySignal;
    const entered=Promise.withResolvers(),clock=new AbortController(),journal=[];
    if(fault==='timeout')sub.mock.method(AbortSignal,'timeout',ms=>{
      assert.equal(ms,plan.limits.providerTimeoutMs);
      return clock.signal;
    });
    const relay=createJ7ProviderRelay({...bound,project,authorizeDispatch:()=>authorized,record:event=>journal.push(event),
      async exchange(url,{signal}){
        calls++;
        if(calls===1)return response(url,{id:plan.model});
        if(calls===2)return response(url,{object:'response.input_tokens',input_tokens:512});
        if(fault==='timeout'){
          deliverySignal=signal;
          entered.resolve();
          return new Promise(()=>{});
        }
        if(fault==='revokedAfterHeaders')authorized=false;
        if(fault==='revokedDuringBody'){
          const stream=new ReadableStream({pull(controller){
            authorized=false;
            controller.enqueue(Buffer.from(JSON.stringify(normalReply())));
            controller.close();
          }},{highWaterMark:0});
          const reply=new Response(stream);
          Object.defineProperty(reply,'url',{value:url.href});
          return reply;
        }
        return response(url,normalReply(),fault==='wrongProject'?'proj_different_fixture':project);
      }});
    await relay.verifyModel();
    const first=plan.cases[0],pending=relay.fetch(request(first));
    if(fault==='timeout'){
      await entered.promise;
      assert.equal(deliverySignal.aborted,false);
      clock.abort(new DOMException('relay deadline','TimeoutError'));
    }
    const rejected=await pending;
    assert.equal(rejected.status,503);
    assert.equal(await rejected.text(),'');
    if(fault==='timeout')assert.equal(deliverySignal.aborted,true);
    assert.equal((await relay.fetch(request(first))).status,503);
    assert.equal(calls,3);
    assert.equal(relay.usage().inFlight,null);
    assert.equal(relay.usage().active,false);
    assert.equal(relay.usage().reservedNanoUsd,first.countReserveNanoUsd+first.generationReserveNanoUsd);
    assert.equal(journal.at(-1).state,'UNKNOWN');
    assert.equal(journal.at(-1).kind,'generation');
  });
});
