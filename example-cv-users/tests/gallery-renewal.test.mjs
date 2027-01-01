import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID}from'node:crypto'
import {renewalPlan}from'../scripts/showcase/renewal.mjs'
import {checkEdge}from'../scripts/showcase/cdn.mjs'
import {compareEdges}from'../scripts/showcase/compare-edges.mjs'

const origin='https://sites.example-cv.com/synthetic-demo'
const current={ECV_MEDIA_TRANSFER:'synthetic-v1',ECV_GALLERY_ORIGIN:origin,ECV_MEDIA_PILOT_SITE:randomUUID(),
 ECV_GALLERY_MANIFEST:randomUUID(),ECV_GALLERY_EPOCH:randomUUID(),ECV_GALLERY_ACTIVE:'yes',ECV_GALLERY_END:'9000'}
test('only the exact verified, still-active fictional lease can receive an expiry-only delta',()=>{
 const status=renewalPlan({current},1000)
 const approval={target:status.target,syntheticOnly:true,expiresAt:19000,reviewedAt:990,currentReceiptVerified:true,pauseAndRevocationVerified:true}
 assert.deepEqual(renewalPlan({current,approval},1000).delta,{ECV_GALLERY_END:'19000'})
 for(const change of [{ECV_GALLERY_ACTIVE:'no'},{ECV_MEDIA_PILOT_SITE:randomUUID()},{ECV_GALLERY_EPOCH:randomUUID()},{ECV_GALLERY_ORIGIN:origin+'z'}]){
  assert.throws(()=>renewalPlan({current:{...current,...change},approval},1000))
 }
 assert.throws(()=>renewalPlan({current,approval},9000))
 assert.throws(()=>renewalPlan({current,approval:{...approval,syntheticOnly:false}},1000))
})
test('two regions compare the same pixels and retired handles without sending private paths',async()=>{
 const site=current.ECV_MEDIA_PILOT_SITE
 const paths=['/images/'+randomUUID()+'.detail.png']
 const pair={before:[],after:[]}
 for(const region of ['LHR','CDG'])for(const expected of [200,404]){
  const report=await checkEdge({approvedSynthetic:true,site,origin,region,paths,expected},origin+'@'+site,
   async()=>new Response(expected===404?null:Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(64)]),
    {status:expected,headers:{'cf-cache-status':'BYPASS','cf-ray':'abc-'+region,'content-type':'image/png','cache-control':'private, no-store'}}))
  report.result[0].at=new Date(expected===200?1000:2000).toISOString()
  assert.equal(JSON.stringify(report).includes(paths[0]),false)
  pair[expected===200?'before':'after'].push(report)
 }
 assert.equal(compareEdges(pair).verifiedPairs,2)
 for(const fields of [{bytes:1},{cache:'HIT'},{pop:'CDG'},{status:200},{pathHash:'0'.repeat(64)}]){
  const invalid=structuredClone(pair);Object.assign(invalid.after[0].result[0],fields)
  assert.throws(()=>compareEdges(invalid))
 }
})

test('paused or expired personal leases allow text-only publication without staging grants',async()=>{
 const {personalAction}=await import('../lib/assets/gallery-pilots.mjs')
 const {transition}=await import('../lib/assets/consent-state.mjs')
 for(const profile of [{expiresAt:9000,enabled:false},{expiresAt:1000,enabled:true}]){
  assert.equal(personalAction(profile,'prepare',{},1000),'text-only')
  assert.equal(personalAction(profile,'owner-choice',{decision:null},1000),'text-only')
  assert.equal(personalAction(profile,'owner-choice',{decision:false},1000),'owner-choice')
  assert.equal(personalAction(profile,'commit',{action:'withdraw'},1000),'commit')
  const op=personalAction(profile,'commit',{action:'publish'},1000)
  assert.equal(op,'restore')
  const s={live:{avatar:{}},grants:{avatar:{}},pending:{old:{}},version:5}
  transition(s,op,{},randomUUID)
  assert.deepEqual(s,{live:{},grants:{},pending:{},version:5})
 }
 assert.equal(personalAction(undefined,'prepare',{},1000),'prepare')
 assert.equal(personalAction({enabled:true,expiresAt:1001},'prepare',{},1000),'prepare')
})
