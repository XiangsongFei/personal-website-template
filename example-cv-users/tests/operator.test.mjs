import {test}from'node:test'
import assert from'node:assert/strict'
import {coverage,capacities,sqlPlan}from'../scripts/rehearsal/operator.mjs'
const file={kind:'image',size:700000,ref:'a'.repeat(64),sha:'b'.repeat(64)}
const current={files:[file],pending:0,version:'170012'}
const point={...current,decrypted:true,objectReadback:true,reconciledRevocations:true}
test('new and replaced files force a new verified recovery point',()=>{
 assert.equal(coverage(current,point).restored,true)
 assert.equal(coverage(current,current).restored,false)
 assert.equal(coverage({...current,files:[file,{...file,ref:'c'.repeat(64)}]},point).missing,1)
 assert.equal(coverage({...current,pending:1},point).restored,false)
 assert.equal(coverage(current,{...point,files:[{...file,sha:'d'.repeat(64)}]}).mismatch,1)
 assert.equal(coverage(current,{...point,reconciledRevocations:false}).restored,false)
 assert.throws(()=>coverage(current,{...point,files:[file,file]}))
})
test('database output defaults to read only and embedded release guards survive',()=>{
 for(const d of ['up','down'])for(const role of ['members','original']){
  assert.match(sqlPlan(d,role),/^BEGIN READ ONLY;[\s\S]+ROLLBACK;\n$/)
  const body=sqlPlan(d,role,true)
  assert.match(body,/^BEGIN;[\s\S]+COMMIT;\n$/)
  assert.equal(body.match(/^COMMIT;/gm).length,1)
  assert.match(body,/170012/)
 }
 assert.throws(()=>sqlPlan('activate','original'))
})
test('capacity is an upper bound, no invented prices',()=>{
 assert.equal(capacities(1).upperBytesForPng,52428800)
 assert.equal(capacities(1).upperStorageOnlyUsd,null)
 assert.equal(capacities(1024,1000000000).upperStorageOnlyUsd,50)
})
