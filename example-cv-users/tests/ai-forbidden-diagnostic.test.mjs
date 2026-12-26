import test from 'node:test';
import assert from 'node:assert/strict';
import {diagnoseForbidden,forbiddenHeader,parseForbiddenHeader} from '../lib/ai/forbidden-diagnostic.ts';
import {responsesProvider} from '../lib/ai/provider.ts';
import {submitAi} from '../lib/ai/browser-client.ts';
import {exampleInput} from '../lib/ai/mock.ts';
import {ownerAiMeter} from '../lib/ai/owner-wire.ts';
import {workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';
const secret='SYNTHETIC-PRIVATE-SENTINEL';
const id='416e1df0-d6e9-4a09-8ade-37bc38738801';
const json=(error,headers={})=>Response.json({error},{status:403,headers});
const scenarios=[
  ['known region',()=>json({code:'unsupported_country_region_territory',type:'invalid_request_error',message:secret},{'x-request-id':secret}), 'json-error','allowlisted','unsupported_country_region_territory','invalid_request_error','json','present'],
  ['known access',()=>json({code:'permission_denied',type:'permission_error'}),'json-error','allowlisted','permission_denied','permission_error','json','missing'],
  ['unknown private',()=>json({code:secret,type:secret,param:secret}),'json-error','unclassified','unclassified','unclassified','json','missing'],
  ['null values',()=>json({code:null,type:null}),'json-error','null','unclassified','null','json','missing'],
  ['missing code',()=>json({message:secret}),'json-error','missing','unclassified','missing','json','missing'],
  ['wrong shape',()=>Response.json({error:[secret]},{status:403}),'json-no-error','missing','unclassified','missing','json','missing'],
  ['html',()=>new Response('<html>'+secret+'</html>',{status:403,headers:{'content-type':'text/html'}}),'malformed','missing','unclassified','missing','html','missing'],
  ['text',()=>new Response(secret,{status:403}),'malformed','missing','unclassified','missing','text','missing'],
  ['oversize',()=>new Response(secret.repeat(300),{status:403}),'oversize','missing','unclassified','missing','text','missing'],
  ['empty',()=>new Response(' ',{status:403}),'empty','missing','unclassified','missing','text','missing'],
  ['missing body',()=>new Response(null,{status:403}),'missing-body','missing','unclassified','missing','missing','missing'],
  ['malformed json',()=>new Response('{'+secret,{status:403,headers:{'content-type':'application/problem+json'}}),'malformed','missing','unclassified','missing','json','missing'],
  ['read error',()=>new Response(new ReadableStream({start(c){c.error(new Error(secret));}}),{status:403}),'read-error','missing','unclassified','missing','missing','missing'],
  ['stalled stream',()=>new Response(new ReadableStream({start(){}}),{status:403}),'read-timeout','missing','unclassified','missing','missing','missing'],
];
for(const [name,response,bodyState,codeState,providerCode,errorType,mime,requestId] of scenarios)test('403 '+name+' is categorically bounded',async()=>{
  const started=Date.now();
  const expected={bodyState,codeState,providerCode,errorType,mime,requestId,attemptId:id};
  const detail=await diagnoseForbidden(response(),id);
  assert.deepEqual(detail,expected);
  assert.deepEqual(parseForbiddenHeader(forbiddenHeader(detail)),expected);
  assert(!JSON.stringify(detail).includes(secret));
  assert(Date.now()-started<3000);
});
test('rejects injected headers, arbitrary identifiers and inconsistent classifications',()=>{
  const header='http-error:403:permission_denied:json-error:allowlisted:permission_error:json:present:'+id;
  for(const value of [null,header+':'+secret,header.replace('permission_denied',secret),header.replace('allowlisted','missing'),
    header.replace('json-error','empty'),header.replace(id,secret),header.replace('403','429'),header.replace('json:present','text:unknown')])
    assert.equal(parseForbiddenHeader(value),undefined);
});
test('provider generates one opaque request correlation, reports 403 once, no result or secret',async()=>{
  const events=[],calls=[];
  const provider=responsesProvider({model:'gpt-6.2-sol',apiKey:secret,meter:ownerAiMeter,diagnostic:event=>events.push(event),
    transport:async(url,init)=>{calls.push({url,correlation:new Headers(init.headers).get('x-client-request-id')});
      return json({code:'permission_denied',message:secret},{'x-request-id':secret});}});
  const input=exampleInput('translate','projects','zh');
  assert.deepEqual(await provider(input),{state:'provider-error'});
  assert.equal(calls.length,1);assert.equal(events.length,1);
  assert.equal(calls[0].correlation,events[0].forbidden.attemptId);
  assert.ok(parseForbiddenHeader(forbiddenHeader(events[0].forbidden)));
  assert(!JSON.stringify(events).includes(secret));
  await provider(input);assert.notEqual(calls[0].correlation,calls[1].correlation);
});
test('browser accepts only a validated 502 owner diagnostic in the matching workspace; no persistence of details',async()=>{
  const original=globalThis.fetch;
  const input={...exampleInput('translate','projects','zh'),binding:null,requestId:crypto.randomUUID()};
  const header='http-error:403:permission_denied:json-error:allowlisted:permission_error:json:present:'+id;
  const cases=[
    ['owner matching',false,502,'provider-error',true,header,true],
    ['synthetic',true,502,'provider-error',true,header,false],
    ['wrong scope',false,502,'provider-error',false,header,false],
    ['wrong status',false,503,'provider-error',true,header,false],
    ['wrong state',false,502,'output-invalid',true,header,false],
    ['bad header',false,502,'provider-error',true,secret,false],
  ];
  try{
    for(const [name,synthetic,status,state,matching,diagnostic,expected] of cases){
      const scope=crypto.randomUUID();let calls=0;
      globalThis.fetch=async()=>{calls++;return Response.json({state},{status,headers:{[workspaceScopeHeader]:matching?scope:'wrong','X-ECV-AI-Diagnostic':diagnostic}});};
      const result=await submitAi(scope,AbortSignal.timeout(1000),{...input,requestId:crypto.randomUUID()},synthetic);
      assert.equal(!!result.forbidden,expected,name);
      assert.equal(calls,1,name);
      assert(!JSON.stringify(result).includes(secret));
    }
  }finally{globalThis.fetch=original;}
});
