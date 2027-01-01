// These cases use only isolated runtimes and a deliberately synthetic Echo.
// An expected fault is not a successful remote call.
import test from 'node:test'
import assert from 'node:assert/strict'
import {diagnose} from './diagnose.mjs'
import {resultFor,stages} from './segments.mjs'

test('no remote role or origin is accepted as a diagnostic scenario',async()=>{
 for(const value of ['Commissioning','Recovery','other','remote','http://example.invalid'])await assert.rejects(diagnose(value),/MODE/)
})
test('a timeout is not a non-delivery receipt',()=>{
 const observed=[]
 for(const [step,expected] of [
  ['DISPATCH','NO_LOOPBACK'],['LOOPBACK_RECEIVED','NO_PROXY_REQUEST'],
  ['PROXY_REQUEST','PROXY_NOT_FORWARDING'],['UPSTREAM_REQUEST','NO_UPSTREAM_UPGRADE'],
  ['UPSTREAM_UPGRADED','NO_PROXY_UPGRADE'],['PROXY_UPGRADED','NO_TARGET_OBSERVATION'],
  ['TARGET_RECEIVED','UPSTREAM_PENDING'],['TARGET_RETURN','NO_UPSTREAM_REPLY'],
  ['UPSTREAM_REPLY_BYTES','RETURN_NOT_FORWARDED'],['PROXY_REPLY_BYTES','RECEIPT_PENDING']
 ]){
  observed.push({step})
  assert.equal(resultFor([...observed,{step:'CALL_TIMEOUT'}]),expected)
 }
})
test('pinned private transport: exact synthetic reply, two disconnects, two stalls, pause and cleanup',async()=>{
 const report=await diagnose('diagnose')
 assert.equal(report.matched,true,JSON.stringify(report))
 assert.equal(report.remote,'NOT_RUN')
 assert.equal(report.production,'NOT_RUN')
 assert.equal(report.recovery,'UNKNOWN')
 assert.equal(report.commissioning,'UNKNOWN')
 assert.doesNotMatch(JSON.stringify(report),/https?:|wss?:|127\.0\.0\.1|authorization|cookie|credential|secret|payload|connectionString|\b[\da-f]{8}-[\da-f-]{27}\b/i)
 assert.deepEqual(report.cases.map(row=>row.classification),[
  'VERIFIED','PROXY_NOT_FORWARDING','DISCONNECT_BEFORE_UPGRADE','NO_TARGET_OBSERVATION',
  'DISCONNECT_AFTER_REPLY','RETURN_NOT_FORWARDED','VERIFIED'
 ])
 const accepted=new Set([...stages,'DISPATCH','CALL_TIMEOUT','CLEANUP_TIMEOUT','EXIT'])
 for(const row of report.cases){
  const seq=row.events.map(e=>e.step)
  assert.equal(seq.filter(k=>k==='DISPATCH').length,1)
  assert.equal(seq.filter(k=>k==='LOOPBACK_RECEIVED').length,1)
  assert.equal(seq.at(-1),'EXIT')
  for(const [i,item] of row.events.entries()){
   assert.deepEqual(Object.keys(item),['step','ms'])
   assert.ok(accepted.has(item.step))
   assert.ok(Number.isSafeInteger(item.ms)&&item.ms>=(row.events[i-1]?.ms??0))
  }
  if(row.name==='slowCleanup'){
   assert.equal(row.cleanup,'UNCONFIRMED')
   assert.ok(seq.includes('CLEANUP_TIMEOUT'))
  }else{
   assert.equal(row.cleanup,'CLOSED')
   for(const stage of ['CALLER_DISPOSED','SERVER_DISPOSED','PROXY_DISPOSED','DOWNLINK_DISPOSED','UPLINK_DISPOSED'])
    assert.ok(seq.includes(stage),stage)
  }
 }
 const echo=report.cases[0].events.map(e=>e.step)
 let last=-1
 for(const key of ['DISPATCH','LOOPBACK_RECEIVED','PROXY_REQUEST','UPSTREAM_REQUEST',
  'UPSTREAM_UPGRADED','PROXY_UPGRADED','PROXY_REQUEST_BYTES','UPSTREAM_REQUEST_BYTES',
  'TARGET_RECEIVED','TARGET_RETURN','UPSTREAM_REPLY_BYTES','PROXY_REPLY_BYTES','REPLY_MATCHED','VERIFIED','CLEANING','DISPOSED','EXIT']){
  const index=echo.indexOf(key)
  assert.ok(index>last,key)
  last=index
 }
})
