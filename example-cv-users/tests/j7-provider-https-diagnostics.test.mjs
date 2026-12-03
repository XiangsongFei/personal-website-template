import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createJ7HttpsExchange} from '../scripts/j7/provider-https.mjs';
import {buildJ7ProviderCandidate} from '../scripts/j7/provider-candidate.mjs';

const {plan}=buildJ7ProviderCandidate();
const project='proj_synthetic_j7_diagnostics';
const secret='sk-synthetic-j7-diagnostics-only';
const providerRequestId='req_fixture_identifier_not_persisted';
const clientRequestId='ff8514ef-5a61-409a-bfd1-fe957df98e6e';
const target=new URL(plan.transport.modelEndpoint);

function reply(status=200){
  const response=Response.json({id:plan.model,bodyShouldNotBePersisted:'fixture-body'},{
    status,headers:{'x-request-id':providerRequestId},
  });
  Object.defineProperty(response,'url',{value:target.href});
  return response;
}
function fixture(send,signal=new AbortController().signal){
  const rows=[],http=[];
  const exchange=createJ7HttpsExchange({plan,project,apiKey:secret,send,
    claim:()=>({kind:'modelLookup',caseId:null,clientRequestId}),record:row=>http.push(row),
    recordDiagnostic:row=>rows.push(row)});
  const invoke=()=>exchange(target,{method:'GET',redirect:'error',signal,headers:{'OpenAI-Project':project}});
  return {rows,http,invoke};
}
function checkPair(rows){
  assert.equal(rows.length,2);
  const [start,finish]=rows;
  assert.equal(start.event,'start');
  assert.match(start.startedAt,/Z$/);
  assert.equal(finish.event,'finish');
  assert.equal(finish.startedAt,start.startedAt);
  assert.match(finish.endedAt,/Z$/);
  assert.ok(Number.isInteger(finish.elapsedMs)&&finish.elapsedMs>=0);
  assert.equal(finish.clientRequestId,clientRequestId);
  for(const sensitive of [secret,providerRequestId,'fixture-body','Authorization','stack','error message'])
    assert.ok(!JSON.stringify(rows).includes(sensitive));
  return finish;
}

test('success records ordered timing, correlation and safe milestones without payload or headers',async()=>{
  const r=fixture(async(url,init)=>{
    assert.equal(url.href,target.href);
    assert.equal(init.headers['X-Client-Request-Id'],clientRequestId);
    init.observe('socket');
    init.observe('dns-resolved');
    init.observe('tcp-connected');
    init.observe('tls-verified');
    init.observe('request-stream-finished');
    return reply();
  });
  assert.equal((await r.invoke()).status,200);
  const done=checkPair(r.rows);
  assert.equal(done.outcome,'accepted');
  assert.equal(done.phase,'response-validation');
  assert.equal(done.httpStatus,200);
  assert.equal(done.providerRequestIdReceived,true);
  assert.equal(done.tlsVerified,true);
  assert.equal(done.requestStreamFinished,true);
  assert.equal(r.http.length,1);
  assert.notEqual(r.http[0].providerRequestSHA256,providerRequestId);
});

for(const scenario of [
  {name:'DNS failure',markers:['socket','dns-error'],code:'ENOTFOUND',phase:'dns-error'},
  {name:'connection refusal',markers:['socket','dns-resolved'],code:'ECONNREFUSED',phase:'dns-resolved'},
  {name:'certificate verification failure',markers:['socket','tcp-connected'],code:'UNABLE_TO_VERIFY_LEAF_SIGNATURE',phase:'tcp-connected'},
  {name:'socket reset without HTTP headers',markers:['socket','tcp-connected','tls-verified','request-stream-finished'],code:'ECONNRESET',phase:'tls-verified'},
]){
  test(scenario.name+' retains the error code, keeps HTTP evidence absent, and does not retry',async()=>{
    let calls=0;
    const r=fixture(async(_url,init)=>{
      calls++;
      scenario.markers.forEach(marker=>init.observe(marker));
      throw Object.assign(new Error('error message '+secret),{code:scenario.code});
    });
    await assert.rejects(r.invoke(),{code:scenario.code});
    const done=checkPair(r.rows);
    assert.deepEqual(done.error,{type:'Error',code:scenario.code});
    assert.equal(done.phase,scenario.phase);
    assert.equal(done.httpStatus,null);
    assert.equal(done.providerRequestIdReceived,false);
    assert.equal(done.deadlineReached,false);
    assert.equal(r.http.length,0);
    assert.equal(calls,1);
  });
}

test('HTTP refusal records the actual status and only the presence or digest of the request identifier',async()=>{
  const r=fixture(async()=>reply(403));
  await assert.rejects(r.invoke(),/J7_HTTPS_RESPONSE$/);
  const done=checkPair(r.rows);
  assert.equal(done.httpStatus,403);
  assert.equal(done.providerRequestIdReceived,true);
  assert.equal(done.error.code,'J7_HTTPS_RESPONSE');
  assert.equal(r.http[0].status,403);
});

test('deadline records synchronously and ignores a late transport response',async()=>{
  const timeout=new AbortController();
  let release;
  const r=fixture(async(_url,init)=>{
    init.observe('socket');
    init.observe('tcp-connected');
    await new Promise(resolve=>{release=resolve;});
    init.observe('http-headers',200,providerRequestId);
    return reply();
  },timeout.signal);
  const pending=r.invoke();
  timeout.abort(new DOMException('error message '+secret,'TimeoutError'));
  const done=checkPair(r.rows);
  assert.equal(done.deadlineReached,true);
  assert.equal(done.error.type,'TimeoutError');
  assert.equal(done.httpStatus,null);
  release();
  await assert.rejects(pending,{name:'TimeoutError'});
  assert.equal(r.rows.length,2);
  assert.equal(r.http.length,0);
});

test('unknown nested exception codes and strings are never serialized',async()=>{
  const r=fixture(async()=>{
    throw new Error('error message',{cause:Object.assign(new Error(secret),{code:'private path '+secret})});
  });
  await assert.rejects(r.invoke());
  const done=checkPair(r.rows);
  assert.deepEqual(done.error,{type:'Error',code:null});
  assert.equal(done.phase,'request-construction');
});

test('failure to persist the start diagnostic prevents transport',async()=>{
  let sent=false;
  const exchange=createJ7HttpsExchange({plan,project,apiKey:secret,
    claim:()=>({kind:'modelLookup',caseId:null,clientRequestId}),record(){},
    recordDiagnostic(){throw new Error('simulated journal write failure');},
    send:async()=>{sent=true;return reply();}});
  await assert.rejects(exchange(target,{method:'GET',redirect:'error',
    signal:new AbortController().signal,headers:{'OpenAI-Project':project}}),/simulated journal write failure/);
  assert.equal(sent,false);
});
