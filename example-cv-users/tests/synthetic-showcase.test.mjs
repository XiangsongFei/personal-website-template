import {test}from'node:test'
import assert from'node:assert/strict'
import {randomUUID}from'node:crypto'
import {collection}from'../scripts/showcase/collection.mjs'
import {assets,seed}from'../scripts/showcase/seed.mjs'
import {checkEdge}from'../scripts/showcase/cdn.mjs'
import {inspectPhoto}from'../lib/assets/photo-intake.node.mjs'
test('ten bilingual projects, stable identities and private PNG boundaries',async()=>{
 const first=collection(),next=collection()
 assert.deepEqual(first,next)
 assert.equal(first.projects.entries.length,10)
 const pictures=await assets()
 assert.equal(new Set(pictures.map(x=>x.digest)).size,11)
 for(const p of pictures){
  const checked=await inspectPhoto(new Blob([p.bytes]).stream(),p.kind,'png-v2',AbortSignal.timeout(8000))
  assert.equal(checked.sha256,p.digest)
 }
})
test('no save on an existing or mismatched profile',async()=>{
 const site=randomUUID()
 const handler=async(path,data)=>{
  assert.equal(data,undefined)
  if(path==='/api/files')return {siteId:site,files:[],references:{}}
  return {snapshot:{siteId:site,sections:[{section:'profile',revision:1,content:{}}]}}
 }
 await assert.rejects(seed(handler,{site,confirm:site+'@save',mode:'save'}),/DIFFERENT/)
 await assert.rejects(seed(handler,{site,mode:'grant'}),/CONFIRM/)
})
test('trial edge plans do not perform requests, stale responses and residual bodies fail',async()=>{
 const origin='https://sites.example-cv.com/synthetic-trial'
 const q={site:'synthetic',region:'node1',approvedSynthetic:true,origin,paths:['/images/'+randomUUID()+'.detail.webp'],expected:404}
 assert.equal((await checkEdge(q,null,assert.fail)).plan,true)
 for(const [cache,body,ok] of [['HIT',null,false],['BYPASS','stale',false],['DYNAMIC',null,true]]){
  const out=await checkEdge(q,origin+'@synthetic',async()=>new Response(body,{status:404,headers:{'cache-control':'no-store','cf-cache-status':cache}}))
  assert.equal(out.ok,ok)
 }
})
