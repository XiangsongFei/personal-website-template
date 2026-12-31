import {runtime}from'./runtime.mjs'
import assert from'node:assert/strict'
import {test}from'node:test'
import {mkdtempSync,readFileSync}from'node:fs'
import {randomUUID as id}from'node:crypto'
import {tmpdir}from'node:os'
import {join}from'node:path'
import {nativeService}from'../lib/assets/native-binding.mjs'
test('compiled Users named SQLite class, persistent consent, R2 pins and restore fence',async t=>{
 const root=process.env.SYNTHETIC_GALLERY
 const {objects,...values}=JSON.parse(readFileSync(join(root,'prepared.json')))
 const pins=JSON.parse(values.ECV_GALLERY_PINS)
 const site=id(),origin='https://sites.example-cv.com/example-demo'
 const config={...values,ECV_MEDIA_TRANSFER:'synthetic-v1',ECV_MEDIA_PILOT_SITE:site,ECV_FILE_WORKSPACE:'private-pilot-v1',
  ECV_GALLERY_ACTIVE:'yes',ECV_GALLERY_END:String(Date.now()+300000),ECV_GALLERY_ORIGIN:origin}
 const dir=mkdtempSync(join(tmpdir(),'native-gallery-'))
 let mf,bucket,author
 async function start(){
  mf=runtime({resourcePersistencePath:dir,bindings:config,
   durableObjects:{ECV_GALLERY_STATE:{className:'PortfolioGrants',useSQLite:true}},
   r2Buckets:{USERS_PRIVATE_FILE_R2:'offline-gallery'}})
  await mf.ready
  bucket=await mf.getR2Bucket('USERS_PRIVATE_FILE_R2')
  const ns=await mf.getDurableObjectNamespace('ECV_GALLERY_STATE')
  author=nativeService({...config,ECV_GALLERY_STATE:ns})
 }
 await start()
 t.after(()=>mf.dispose())
 const post=async(op,body)=>author.fetch('https://media.internal/'+op,{method:'POST',body:JSON.stringify({site,...body}),headers:{'content-type':'application/json'}})
 for(const ob of objects)await bucket.put(ob.path,readFileSync(join(root,ob.hash+'.webp')))
 let revision=0,snapshot=id(),version=0
 const projects=pins.slice(1).map(()=>id()),refs={}
 const grant=async(i,decision=true)=>{
  const slot=i?'project:'+projects[i-1]:'avatar'
  refs[slot]??=id()
  const response=await post('owner-choice',{revision:++revision,slot,current:refs[slot],decision,
   projection:{size:pins[i].size,sha256:pins[i].sha256}})
  assert.equal(response.status,200)
 }
 async function publish(){
  const requestId=id()
  assert.equal((await post('prepare',{version,requestId,refs})).status,200)
  snapshot=id()
  assert.equal((await post('commit',{action:'publish',refs,receipt:{requestId,site_id:site,changed:true,pointer:{revision:++version,snapshotId:snapshot}}})).status,200)
 }
 const get=(path=null)=>post('visitor',{origin,snapshot,revision:version,projects,path})
 const rows=async()=>(await (await get()).json()).images
 await publish();assert.deepEqual(await rows(),[])
 for(let i=10;i>=0;i--)await grant(i)
 assert.deepEqual(await rows(),[])
 await publish()
 const all=await rows();assert.equal(all.length,11)
 for(const [i,r]of all.entries()){
  assert.equal(r.slot,i?'project:'+projects[i-1]:'avatar')
  for(const tier of i?['thumb','detail']:['thumb']){
   const result=await get(r.handle+'.'+tier+'.webp')
   assert.equal(result.status,200)
   assert.match(result.headers.get('cache-control'),/no-store/)
   assert.deepEqual(Buffer.from(await result.arrayBuffer()),readFileSync(join(root,pins[i][tier]+'.webp')))
  }
 }
 const old=all[2].handle+'.detail.webp'
 await grant(2,false)
 assert.equal((await get(old)).status,404)
 await mf.dispose();await start()
 assert.equal((await rows()).length,10)
 assert.equal((await get(old)).status,404)
 await grant(2);await publish()
 assert.equal((await get(old)).status,404)
 const renewed=(await rows())[2].handle+'.detail.webp'
 assert.equal((await get(renewed)).status,200)
 await post('restore',{})
 assert.equal((await get(renewed)).status,404)
 assert.deepEqual(await rows(),[])
 await grant(2);await publish()
 const last=(await rows())[0].handle+'.detail.webp'
 assert.equal((await get(last)).status,200)
 await mf.dispose();config.ECV_GALLERY_PREVIOUS=config.ECV_GALLERY_EPOCH;config.ECV_GALLERY_EPOCH=id();await start()
 assert.equal((await get(last)).status,404)
 await mf.dispose()
 const successor=config.ECV_GALLERY_EPOCH
 config.ECV_GALLERY_EPOCH=config.ECV_GALLERY_PREVIOUS;config.ECV_GALLERY_PREVIOUS=successor
 await start()
 assert.equal((await get(last)).status,404)
 assert.equal((await get(renewed)).status,404)
})
