import {test}from'node:test'
import assert from'node:assert/strict'
import {readFileSync}from'node:fs'
import {plan}from'../scripts/host/gallery-rollback.mjs'
const target=JSON.parse(readFileSync(new URL('../scripts/host/gallery-rollback.example.json',import.meta.url)))
test('preserve recovery, append exactly one class, never migrate again on rollback',()=>{
 const steps=plan(target)
 const {closed,fallback,visitor,visitorOff}=steps
 assert.deepEqual(steps.appendOnce,[{tag:target.tag,new_sqlite_classes:['PortfolioGrants']}])
 assert.deepEqual(closed.durable_objects.bindings[0],target.durable_objects.bindings[0])
 assert.deepEqual(closed.migrations,[...target.migrations,...steps.appendOnce])
 assert.deepEqual(fallback,{...closed,main:'rollback.js',no_bundle:true})
 assert.equal(closed.vars.ECV_GALLERY_ACTIVE,'no')
 assert.equal(fallback.name,target.name)
 assert.deepEqual(plan({...target,...closed}).appendOnce,[])
 assert.deepEqual(visitor.services[0],visitorOff.services[0])
 assert.deepEqual(visitor.services[1],{binding:'SITE_MEDIA',service:target.name,entrypoint:'PortfolioRead'})
 assert.ok(!Object.hasOwn(visitorOff.vars,'SITE_MEDIA_ORIGIN'))
})
test('unrecognized history, tag changes, mixed declarations and partial bindings stop',()=>{
 const {closed}=plan(target)
 for(const diff of [{migrations:[]},{tag:'users-v1'}, {exports:{PortfolioGrants:{}}}, {durable_objects:{bindings:[]}},
  {migrations:closed.migrations},{durable_objects:closed.durable_objects},{...closed,tag:'changed'},
  {...closed,migrations:[...closed.migrations,{tag:'remove',deleted_classes:['PortfolioGrants']}]}]){
  assert.throws(()=>plan({...target,...diff}))
 }
})
