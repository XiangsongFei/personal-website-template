// Run from the Users directory. Local fixtures and local files only.
import {initialize,rotate,cleanStore,activate,boundControl}from'../lib/assets/recovery-generation.mjs'
import {mkdtempSync,copyFileSync,constants} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {randomUUID as uuid,createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {fileURLToPath,pathToFileURL} from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
const local=f=>import(pathToFileURL(resolve(f)))
const {imagePolicy}=await local('lib/assets/image-policy.node.mjs')
const {portfolio}=await local('lib/assets/visitor-portfolio.node.mjs')
const {portfolioVariants}=await local('lib/assets/portfolio-variants.node.mjs')
const {fixturePng}=await local('tests/fixtures/private-assets.mjs')
const origin='https://portfolio.invalid'
const validFor=(site,generation)=>({site,generation,origin,ready:true,reconciled:true,cacheCleared:true,approved:true})
function serve({authority,path,epoch,doc,asset},pause=async()=>{},useGuard=true){
 const site=doc.site,p=imagePolicy(path),state=validFor(site,epoch.generation)
 const existing=async()=>structuredClone(state)
 const g=boundControl(authority,path,site,origin,existing)
 const variants=portfolioVariants(async pin=>{
  assert.equal(pin.site,site);assert.equal(pin.asset,asset);assert.equal(pin.version,doc.revision)
  await pause()
  return {site,asset,kind:'image',sha256:createHash('sha256').update(fixturePng).digest('hex'),size:fixturePng.length,objectVersion:asset,nativeVersion:asset,stream:new Blob([fixturePng]).stream()}
 })
 const application=portfolio({origin,site,generation:epoch.generation,policy:p,control:useGuard?g.control:existing,variants,publication:async()=>structuredClone(doc)})
 return {policy:p,state,close:()=>{p.close();g.close()},get:link=>application.fetch(new Request(origin+link))}
}
if(process.argv[2]==='child'){
 const config=JSON.parse(process.argv[3]),v=serve(config)
 try{for(const path of config.urls){const r=await v.get(path);assert.equal(r.status,config.status);assert.equal((await r.arrayBuffer()).byteLength>0,config.status===200)}}finally{v.close()}
}else test('cold recovery: previously approved snapshot cannot follow the new epoch',async t=>{
 const root=mkdtempSync(join(tmpdir(),'ecv-watermark-')),path=join(root,'current'),authority=join(root,'separate'),backup=join(root,'backup'),fresh=join(root,'fresh')
 const site=uuid(),asset=uuid(),project=uuid(),slot='project:'+project
 const doc={site,origin,approved:true,published:true,name:'QA',revision:1,projects:[{id:project,title:'Test'}],imageSlots:['avatar',slot]}
 const devices=[]
 const host=(...args)=>{const h=serve(...args);devices.push(h);return h}
 t.after(()=>devices.forEach(d=>d.close()))
 const probe=(config,urls,status)=>{
  const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'child',JSON.stringify({...config,urls,status})],{encoding:'utf8'})
  assert.equal(child.status,0,child.stderr)
 }
 function allow(h,revision,decision){
  h.policy.apply('owner-choice',{site,revision,current:asset,decision,slot})
 }
 function publish(h){
  const requestId=uuid(),refs={[slot]:asset}
  h.policy.apply('prepare',{site,version:doc.revision,requestId,refs})
  h.policy.apply('commit',{site,refs,action:'publish',receipt:{requestId,site_id:site,pointer:{revision:++doc.revision},changed:true}})
 }
 const urls=async v=>[...(await(await v.get('/')).text()).matchAll(/(?:href|src)="(\/images\/.+?\.webp)"/g)].map(x=>x[1])
 initialize(authority,site)
 const epoch=rotate(authority,site,0),proof={...epoch,reconciled:true,cacheCleared:true,allInstancesChecked:true}
 cleanStore(path,epoch)
 const source={authority,epoch,path,doc,asset},a=host(source),b=host(source)
 activate(authority,path,epoch,proof)
 allow(a,1,true);publish(a)
 const links=await urls(a);assert.equal(links.length,2)
 probe(source,links,200)
 copyFileSync(path,backup,constants.COPYFILE_EXCL)
 let resume,started
 const blocked=new Promise(r=>resume=r),live=new Promise(r=>started=r)
 const delayed=host(source,async()=>{started();await blocked})
 const request=delayed.get(links[0]);await live
 allow(b,2,false)
 const next=rotate(authority,site,1)
 resume();assert.equal((await request).status,404)
 assert.throws(()=>rotate(authority,site,1),/RECOVERY_NOT_READY/)
 const past={...source,path:backup}
 const unsafe=host(past,undefined,false)
 for(const k of links)assert.equal((await unsafe.get(k)).status,200)
 console.log('negative control: stale authority + stale snapshot = 200')
 probe(source,links,404);probe(past,links,404)
 assert.throws(()=>activate(authority,backup,next,{...proof,...next}),/RECOVERY_NOT_READY/)
 cleanStore(fresh,next)
 assert.throws(()=>activate(authority,fresh,next,proof),/RECOVERY_NOT_READY/)
 for(const field of ['allInstancesChecked','cacheCleared','reconciled'])assert.throws(()=>activate(authority,fresh,next,{...proof,...next,[field]:false}),/RECOVERY_NOT_READY/)
 const nextCfg={...source,epoch:next,path:fresh},reader=host(nextCfg)
 assert.deepEqual(await urls(reader),[])
 activate(authority,fresh,next,{...proof,...next})
 assert.throws(()=>activate(authority,path,epoch,proof),/RECOVERY_NOT_READY/)
 probe(past,links,404);probe({...past,epoch:next},links,404);probe(nextCfg,links,404)
 assert.deepEqual(await urls(reader),[])
 allow(reader,1,true);assert.deepEqual(await urls(reader),[])
 publish(reader);const renewed=await urls(reader)
 assert.equal(renewed.length,2);assert.ok(renewed.every(u=>!links.includes(u)))
 probe(nextCfg,links,404);probe(nextCfg,renewed,200)
 reader.state.ready=false;assert.equal((await reader.get(renewed[0])).status,404)
 reader.state.ready=true;reader.state.approved=false;assert.equal((await reader.get(renewed[1])).status,404)
 const inflight=host(nextCfg,async()=>{rotate(authority,site,2)})
 assert.equal((await inflight.get(renewed[1])).status,404)
 probe(nextCfg,renewed,404)
 console.log('two independent readers and restarted process; stale, re-labelled and interrupted restores closed; current explicit republish only')
})
