import test from 'node:test';
import assert from 'node:assert/strict';
import {monitorRequest,summarizeRequests} from '../ops/phase1/monitoring.mjs';

const sample={operation:'read',status:200,elapsedMs:50};
const limits={maxP95Ms:100,maxP99Ms:120,maxErrorRate:0.05};
test('only low-cardinality labels and measurements leave the monitor',()=>{
  const record={...sample,ownerId:'private-owner',siteId:'private-site',actorSid:'private-session',
    payload:'private-text',requestId:'private-id',error:'private-message',url:'private-url'};
  assert.deepEqual(monitorRequest(record),{operation:'read',outcome:'ok',elapsedMs:50,
    poolWaitMs:null,incident:null,alarm:'NONE'});
  const bad={...record,operation:'private-path',status:'private-error',incident:'private-secret'};
  for(const result of [monitorRequest(bad),summarizeRequests([record,bad],limits)])
    assert.doesNotMatch(JSON.stringify(result),/private-/);
});
for(const [status,outcome] of [[200,'ok'],[302,'invalid_response'],[401,'authentication_required'],
  [403,'denied'],[409,'conflict'],[422,'request_error'],[429,'rate_limited'],[503,'service_error'],[504,'timeout']]){
  test('classify '+status+' without inferring cause or business success',()=>{
    assert.equal(monitorRequest({...sample,status}).outcome,outcome);
  });
}
test('positive HTTP alone never confirms a write, a readback or closure',()=>{
  for(const operation of ['save','receipt','stop']){
    const value=monitorRequest({...sample,operation});
    assert.equal(value.outcome,'unconfirmed');
    assert.equal(value.alarm,operation==='stop'?'STOP':'RECONCILE');
    assert.equal(monitorRequest({...sample,operation,result:'confirmed'}).alarm,'NONE');
  }
});
test('a missing response or contradictory receipt remains unconfirmed',()=>{
  for (const fields of [{transport:'network'},{transport:'timeout'},{transport:'invalid_body'},
    {status:503,result:'confirmed'},{status:403},{status:200,result:'rejected'}]){
    assert.equal(monitorRequest({...sample,operation:'save',...fields}).alarm,'RECONCILE');
  }
  assert.equal(monitorRequest({...sample,operation:'save',status:409,result:'rejected'}).alarm,'NONE');
});
test('all observations count toward error rate; nearest rank includes timed-out responses',()=>{
  const raw=Array.from({length:100},(_,n)=>({...sample,elapsedMs:100-n,poolWaitMs:n,status:n<5?504:200}));
  const info=summarizeRequests(raw,limits);
  assert.equal(info.total,100);
  assert.equal(info.errorRate,0.05);
  assert.equal(info.outcomes.timeout,5);
  assert.deepEqual(info.latencyMs,{count:100,p95:95,p99:99});
  assert.deepEqual(info.poolWaitMs,{count:100,p95:94,p99:98});
  assert.equal(info.alarm,'NONE');
  assert.equal(info.executable,false);
  const high=summarizeRequests(raw,{maxP95Ms:94,maxP99Ms:98,maxErrorRate:0.04,maxPoolWaitP99Ms:97});
  assert.equal(high.alarm,'STOP');
  assert.deepEqual(high.breached,['p95','p99','error_rate','pool_wait_p99']);
});
test('no invented zero rates, clocks, limits or pool samples',()=>{
  const empty=summarizeRequests([],limits);
  assert.equal(empty.errorRate,null);
  assert.equal(empty.latencyMs.p99,null);
  assert.equal(empty.alarm,'INCOMPLETE');
  assert.equal(summarizeRequests([sample]).alarm,'INCOMPLETE');
  assert.equal(summarizeRequests([sample],{...limits,maxP95Ms:150}).alarm,'INCOMPLETE');
  assert.equal(summarizeRequests([sample],{...limits,maxPoolWaitP99Ms:1}).alarm,'INCOMPLETE');
  assert.equal(summarizeRequests([sample,{...sample,operation:'preview'}],limits).alarm,'INCOMPLETE');
  assert.equal(summarizeRequests([{...sample,elapsedMs:NaN}],{...limits,maxErrorRate:1}).alarm,'INCOMPLETE');
});
test('independent stop incidents take precedence even with HTTP 200',()=>{
  for(const incident of ['access_violation','false_success','unreconciled','stop_failed']){
    const result=summarizeRequests([{...sample,incident}]);
    assert.equal(result.alarm,'STOP');
    assert.ok(result.reasons.includes(incident));
    assert.equal(result.errors,1);
  }
});
test('uncertain writes retain a reconciliation signal even when a threshold also stops the batch',()=>{
  const events=[{...sample,operation:'save',transport:'timeout'}];
  assert.equal(summarizeRequests(events).alarm,'RECONCILE');
  const result=summarizeRequests(events,limits);
  assert.equal(result.alarm,'STOP');
  assert.ok(result.reasons.includes('receipt_unknown'));
});
test('denial of a receipt read does not settle the original write',()=>{
  const lookup={...sample,operation:'receipt',status:403,result:'rejected'};
  assert.equal(monitorRequest(lookup).alarm,'RECONCILE');
  assert.equal(monitorRequest({...lookup,operation:'save'}).alarm,'NONE');
});
