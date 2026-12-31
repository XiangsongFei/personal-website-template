// Run in example-cv-users. Uses only the project's synthetic PNG.
import {resolve} from 'node:path'
import {randomUUID as id,createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
const {portfolioVariants}=await import(resolve('lib/assets/portfolio-variants.node.mjs'))
const {fixturePng}=await import(resolve('tests/fixtures/private-assets.mjs'))
const site=id(),args=()=>({site,asset:id(),version:1,tier:'thumb',slot:'project:'+id(),grant:id()})
function pin(a){return {site,asset:a.asset,kind:'image',nativeVersion:id(),objectVersion:id(),size:fixturePng.length,sha256:createHash('sha256').update(fixturePng).digest('hex'),stream:new Blob([fixturePng]).stream()}}
function latch(){let open;const wait=new Promise(r=>open=r);return {wait,open}}
test('21 thumbnails finish with bounded work',async()=>{
 let busy=0,max=0
 const service=portfolioVariants(async arg=>{
   busy++;max=Math.max(max,busy)
   await new Promise(t=>setTimeout(t,10));busy--;return pin(arg)
 })
 const outputs=await Promise.allSettled(Array.from({length:21},()=>service(args())))
 assert.equal(outputs.filter(x=>x.status==='fulfilled').length,21)
 assert.ok(max>0&&max<=6)
})
test('revalidate queued work, coalesce same grant and keep finite queue',async()=>{
 let reads=0,permitted=true
 const gate=latch()
 const service=portfolioVariants(async arg=>{reads++;await gate.wait;return pin(arg)})
 const warm=Array.from({length:6},()=>service(args()))
 const key=args()
 const queue=Array.from({length:127},()=>service(args()))
 const other=service({...key,stillCurrent:async()=>permitted})
 const duplicate=service({...key,stillCurrent:async()=>permitted})
 const lost=Promise.all([assert.rejects(other,/VARIANT_REVOKED/),assert.rejects(duplicate,/VARIANT_REVOKED/)])
 try{await assert.rejects(service(args()),/VARIANT_BUSY/);assert.equal(reads,6)}
 finally{permitted=false;gate.open()}
 await Promise.all([...warm,...queue,lost]);assert.equal(reads,133)
 await service({...key,grant:id()});assert.equal(reads,134)
})
test('unavailable source never becomes a public image, new read can retry',async()=>{
 let available=false
 const service=portfolioVariants(async arg=>available?pin(arg):null)
 const item=args()
 await assert.rejects(service(item),/VARIANT_PIN/)
 available=true;assert.ok((await service(item)).length)
})
