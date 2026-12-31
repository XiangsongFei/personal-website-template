import {test} from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtempSync} from 'node:fs'
import {createHash,randomUUID as id} from 'node:crypto'
import {mediaBindings} from '../scripts/controlled/private-bindings.mjs'
import {initialize,rotate,cleanStore,activate} from '../lib/assets/recovery-generation.mjs'
import {putAndVerifyR2} from '../lib/assets/r2-fixed-transport.ts'
import {fixturePng} from './fixtures/private-assets.mjs'

test('two internal readers agree on the committed snapshot and pinned derivative',async t=>{
 const root=mkdtempSync(join(tmpdir(),'bound-')),site=id(),asset=id(),project=id(),slot='project:'+project
 const authority=join(root,'control'),policyPath=join(root,'policy')
 const origin='https://sites.example-cv.com/vault-test'
 initialize(authority,site)
 const epoch=rotate(authority,site,0)
 cleanStore(policyPath,epoch)
 const proof={...epoch,origin,approved:true,ready:true,reconciled:true,cacheCleared:true,allInstancesChecked:true}
 activate(authority,policyPath,epoch,proof)
 let storage,reads=0
 const bucket={
  async put(key,data,{httpMetadata}){
   storage={key,version:id(),httpMetadata,size:data.length,data}
   return {key,version:storage.version}
  },
  async get(key){
   reads++
   return key===storage.key?{...storage,body:new Blob([storage.data]).stream()}:null
  }
 }
 const pin={siteId:site,assetId:asset,kind:'image',sha256:createHash('sha256').update(fixturePng).digest('hex'),
   size:fixturePng.length,objectVersion:id(),publicationRevision:1}
 const receipt=await putAndVerifyR2(bucket,pin,fixturePng,AbortSignal.timeout(5000),'png-v2')
 pin.nativeVersion=receipt.nativeVersion
 const current={site,origin,revision:1,snapshot:id(),projects:[project]}
 let point={...current,published:true,approved:true,generation:1}
 let afterRead
 const opts={site,origin,policyPath,authority,generation:1,expiresAt:Date.now()+60000,
  control:async()=>proof,bucket,pointer:async()=>point,lookup:async()=>{afterRead?.();return pin}}
 const a=mediaBindings(opts),b=mediaBindings(opts)
 t.after(()=>{a.close();b.close()})
 const req=(path,data)=>new Request('https://media.internal/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
 const change=async(action,args)=>assert.equal((await a.ECV_IMAGE_POLICY(req(action,{site,...args}))).status,200)
 const get=path=>b.SITE_MEDIA(req('visitor',{...current,path}))
 const handles=async()=>(await (await get(null)).json()).images
 await change('owner-choice',{slot,current:asset,revision:1,decision:true})
 assert.deepEqual(await handles(),[])
 const refs={[slot]:asset},requestId=id()
 await change('prepare',{requestId,version:0,refs})
 await change('commit',{action:'publish',refs,receipt:{site_id:site,requestId,pointer:{revision:1},changed:true}})
 const path=(await handles())[0].handle+'.detail.webp'
 let response=await get(path)
 assert.equal(response.status,200)
 assert.equal(response.headers.get('content-type'),'image/webp')
 assert.notDeepEqual(Buffer.from(await response.arrayBuffer()),fixturePng)
 const before=reads
 point.projects=[id()]
 assert.equal((await get(path)).status,404)
 assert.equal(reads,before)
 point.projects=[project]
 pin.publicationRevision=2
 assert.equal((await get(path)).status,404)
 assert.equal(reads,before)
 pin.publicationRevision=1
 afterRead=()=>{point.snapshot=id()}
 assert.equal((await get(path)).status,404)
 assert.ok(reads>before)
 afterRead=undefined
 point.snapshot=current.snapshot
 await change('owner-choice',{slot,current:asset,revision:2,decision:false})
 assert.equal((await get(path)).status,404)
 assert.deepEqual(await handles(),[])
 rotate(authority,site,1)
 assert.equal((await get(null)).status,404)
})
