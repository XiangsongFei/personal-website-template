import {test}from'node:test'
import assert from'node:assert/strict'
import {createHash,randomUUID as id}from'node:crypto'
import {mkdtempSync,mkdirSync,copyFileSync,readFileSync}from'node:fs'
import {tmpdir}from'node:os'
import {join}from'node:path'
import sharp from 'sharp'
import {gallery,provision,enable,stop}from'../scripts/host/gallery.mjs'
import {fixturePng}from'./fixtures/private-assets.mjs'

test('persistent gallery: transfer, consent, two hosts, replay, cold restart and restored policy',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'host-'))
 mkdirSync(dir+'/witness')
 const site=id(),origin='https://sites.example-cv.com/demo-case'
 const config={site,origin,generation:1,authority:dir+'/witness/state',policyPath:dir+'/gallery',expiresAt:Date.now()+90000}
 const proof={site,generation:1,reconciled:true,allInstancesChecked:true,cacheCleared:true}
 provision(config,0)
 assert.throws(()=>enable(config,{...proof,cacheCleared:false}))
 const a=id(),b=id(),project=id(),slot='project:'+project
 let revision=0,snapshot=id(),version=0
 const png=await sharp({create:{width:1600,height:900,channels:3,background:'green'}}).png().toBuffer()
 const chunks=[png.subarray(0,8)]
 for(let i=8;i<png.length;){
  const end=i+12+png.readUInt32BE(i)
  if(['IHDR','IDAT','IEND'].includes(png.toString('ascii',i+4,i+8)))chunks.push(png.subarray(i,end))
  i=end
 }
 const projectPng=Buffer.concat(chunks)
 const src=bytes=>({size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),encoded:bytes.toString('base64')})
 const send=(s,path,body)=>s.handle(path==='visitor'?'visitor':'owner',new Request('https://media.internal/'+path,
  {method:'POST',body:JSON.stringify({site,...body})}))
 let g=gallery(config),h=gallery(config)
 t.after(()=>{g.close();h.close()})
 const get=(path=null)=>send(h,'visitor',{origin,projects:[project],snapshot,revision:version,path})
 const grant=(slot,current,bytes)=>send(g,'owner-choice',{revision:++revision,slot,current,decision:true,projection:src(bytes)})
 const publish=async()=>{
  const requestId=id(),refs={avatar:a,[slot]:b}
  assert.equal((await send(g,'prepare',{requestId,version,refs})).status,200)
  snapshot=id()
  assert.equal((await send(g,'commit',{action:'publish',refs,receipt:{requestId,site_id:site,changed:true,pointer:{revision:++version,snapshotId:snapshot}}})).status,200)
 }
 assert.equal((await grant('avatar',a,fixturePng)).status,404)
 enable(config,proof)
 await publish()
 const images=async()=> (await (await get()).json()).images
 assert.deepEqual(await images(),[])
 assert.equal((await grant('avatar',a,fixturePng)).status,200)
 assert.equal((await grant(slot,b,projectPng)).status,200)
 assert.deepEqual(await images(),[])
 await publish()
 const rows=await images()
 assert.equal(rows.length,2)
 const old=rows[1].handle+'.detail.webp'
 const read=async(path,w)=>{
  const r=await get(path)
  assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/)
  const bytes=Buffer.from(await r.arrayBuffer()),metadata=await sharp(bytes).metadata()
  assert.equal(metadata.format,'webp');assert.equal(metadata.width,w)
 }
 await read(old,1600);await read(rows[1].handle+'.thumb.webp',640)
 assert.equal((await get(rows[0].handle+'.detail.webp')).status,404)
 const prior=snapshot;snapshot=id();assert.deepEqual(await images(),[]);snapshot=prior
 g.close();h.close()
 assert.ok(!readFileSync(config.policyPath).includes(projectPng))
 copyFileSync(config.policyPath,dir+'/backup')
 g=gallery(config);h=gallery(config);await read(old,1600)
 await send(g,'owner-choice',{slot,current:b,decision:false,revision:++revision})
 assert.equal((await get(old)).status,404);assert.equal((await images()).length,1)
 g.close();h.close()
 copyFileSync(dir+'/backup',config.policyPath)
 g=gallery(config);h=gallery(config)
 assert.equal((await get(old)).status,404)
 assert.deepEqual(await images(),[])
 await assert.rejects(grant(slot,b,projectPng),/GALLERY_OFFLINE/)
 stop(config)
 assert.equal((await get(old)).status,404)
})
