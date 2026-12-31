// Uses two clean local dist directories and synthetic data only. No cloud bindings.
import {request as http} from 'node:http'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Miniflare,convertV4MiniflareOptions}from'miniflare'
import {readFileSync,readdirSync,mkdtempSync} from 'node:fs'
import {join,resolve,relative} from 'node:path'
import {tmpdir} from 'node:os'
import {randomUUID as id,createHash} from 'node:crypto'
import {textSections} from '../lib/editor/resume-text.ts'
import {sampleText} from '../scripts/s47/full-text.mjs'
import {env as synthetic} from './fixtures/product-text.mjs'
import {plan} from '../scripts/host/gallery-rollback.mjs'
const target=JSON.parse(readFileSync('scripts/host/gallery-rollback.example.json'))
const {origin,name}=target
const config=plan(target)
const deny=()=>{throw Error('EXTERNAL_NETWORK_DISABLED')}
const common={compatibilityDate:'2026-08-15',compatibilityFlags:['nodejs_compat','enable_request_signal'],outboundService:deny}

test('old Users → closed migration → S5 revoke → compatible fallback → same authority → retire epoch',async t=>{
 const {SYNTHETIC_GALLERY:root,LEGACY_USERS_DIST:legacy,ROLLBACK_KIT:kit}=process.env
 assert.ok(root&&legacy&&kit,'local builds and synthetic kit required')
 const {objects,...vars}=JSON.parse(readFileSync(join(root,'prepared.json')))
 const pins=JSON.parse(vars.ECV_GALLERY_PINS)
 const dir=mkdtempSync(join(tmpdir(),'ecv-offline-'))
 const site=id(),sections=Object.fromEntries(textSections.map(k=>[k,null]))
 sections.profile=sampleText('profile')
 sections.projects=sampleText('projects')
 const projects=sections.projects.entries.slice(0,2).map(x=>x.id)
 assert.equal(new Set(projects).size,2)
 let version=1,snapshotId=id(),revision=0,mf,ns,auth
 const refs={}
 const reader=()=>Response.json({origin,siteId:site,snapshotId,publicationRevision:version,references:[],snapshot:{
  basis:{siteId:site,introduction:0,sections:Object.fromEntries(textSections.map(k=>[k,sections[k]?1:0])),appearance:0,methodPairs:0,files:0},
  material:{introduction:{schema_version:1,entries:[]},sections,appearance:null,methodPairs:[],files:[]}}})
 const visitor=readFileSync('.runtime/s5-visitor/index.js','utf8')
 const recoveryName=id()
 const beforeEpoch=vars.ECV_GALLERY_EPOCH
 const go=async(phase,media=true)=>{
  if(mf)await mf.dispose()
  const old=phase==='old',fallback=phase==='fallback',active=phase==='active'
  const dist=old?legacy:fallback?kit:'dist'
  const entry=fallback?config.fallback.main:'index.js'
  const server=resolve(dist,'server')
  const names=readdirSync(server,{recursive:true}).filter(n=>n.endsWith('.js')&&n!==entry)
  const spec=old?target:fallback?config.fallback:config.closed
  const dob=Object.fromEntries(spec.durable_objects.bindings.map(x=>[x.name,{className:x.class_name,useSQLite:true}]))
  const binding=config.visitor.services[1]
  const users={...common,name,modulesRoot:server,
   modules:[entry,...names].map(path=>({type:'ESModule',path:resolve(server,path)})),
   durableObjects:dob,r2Buckets:{USERS_PRIVATE_FILE_R2:'offline-gallery'},
   // Use the production-shaped synthetic contract inside workerd. No network.
   bindings:{...synthetic,
    ...(!old?{...vars,ECV_MEDIA_TRANSFER:'synthetic-v1',ECV_MEDIA_PILOT_SITE:site,ECV_FILE_WORKSPACE:'private-pilot-v1',
     ECV_GALLERY_ACTIVE:active?'yes':'no',ECV_GALLERY_END:String(Date.now()+300000),ECV_GALLERY_ORIGIN:origin}:{})}}
  mf=new Miniflare(convertV4MiniflareOptions({resourcePersistencePath:dir,cf:false,host:'127.0.0.1',port:0,
   workers:[
    {...common,name:'local-visitor',modules:true,script:visitor,bindings:(media?config.visitor:config.visitorOff).vars,
     serviceBindings:{SITE_READER:reader,...(media?{SITE_MEDIA:{name:binding.service,entrypoint:binding.entrypoint}}:{})}},
    users,
    {...common,name:'check-recovery',modules:true,
     durableObjects:{STATE:{scriptName:name,className:'RecoveryState',useSQLite:true}},
     script:"export default {async fetch(req,env){const ns=env.STATE;return Response.json(await ns.get(ns.idFromName(new URL(req.url).pathname)).rate('test',1,600000))}}"}
   ]}))
  await mf.ready
  const probe=await mf.getWorker('check-recovery')
  const response=await probe.fetch('https://checks.invalid/'+recoveryName)
  assert.equal(response.status,200)
  assert.equal(await response.json(),old,'recovery counter must survive '+phase)
  if(!old){
   const current=await mf.getDurableObjectNamespace('ECV_GALLERY_STATE',name)
   const key=current.idFromName('portfolio/v1/'+site)
   ns??=key.toString()
   assert.equal(key.toString(),ns)
   auth=current.get(key)
  }
  const app=await mf.getWorker(name)
  const login=await app.fetch(synthetic.USERS_APP_ORIGIN+'/login',{headers:{accept:'text/html'}})
  assert.equal(login.status,200)
  assert.match(await login.text(),/<form\b/i)
  console.log(phase,'S5 binding',media,'Users login and RecoveryState verified')
 }
 t.after(async()=>{if(mf)await mf.dispose()})
 const post=(op,data)=>auth.fetch('https://media.internal/'+op,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({site,...data})})
 const grant=(i,decision=true)=>{
  const slot='project:'+projects[i],pin=pins[i+1]
  refs[slot]??=id()
  return post('owner-choice',{slot,current:refs[slot],decision,revision:++revision,projection:{sha256:pin.sha256,size:pin.size}})
 }
 const publish=async()=>{
  const requestId=id()
  assert.equal((await post('prepare',{version,requestId,refs})).status,200)
  snapshotId=id()
  assert.equal((await post('commit',{action:'publish',refs,receipt:{requestId,site_id:site,changed:true,pointer:{revision:++version,snapshotId}}})).status,200)
 }
 // Route on the original Host, never on the ephemeral loopback port.
 const visit=async url=>{
  assert.ok(url.startsWith(origin))
  const local=await mf.ready
  return new Promise((ok,fail)=>{
   const req=http(local,{headers:{host:new URL(origin).host,'MF-Original-URL':url,accept:'text/html'}},res=>{
    const chunks=[]
    res.on('data',chunk=>chunks.push(chunk));res.on('error',fail)
    res.on('end',()=>ok(new Response(Buffer.concat(chunks),{status:res.statusCode,headers:res.headers})))
   })
   req.on('error',fail);req.end()
  })
 }
 const page=async(lang='')=>{
  const r=await visit(origin+lang)
  assert.equal(r.status,200)
  const s=await r.text()
  return [...s.matchAll(/(?:src|href)="([^"]+\.webp)"/g)].map(m=>m[1])
 }
 const verify=async(urls,expected,which)=>{
  for(const url of urls){
   const r=await visit(url)
   assert.equal(r.status,expected)
   assert.match(r.headers.get('cache-control'),/no-store/)
   const bytes=Buffer.from(await r.arrayBuffer())
   if(expected===200){
    assert.equal(bytes.subarray(8,12).toString(),'WEBP')
    const tier=url.endsWith('.thumb.webp')?'thumb':'detail'
    const pin=pins[which??Math.floor(urls.indexOf(url)/2)+1]
    const hash=createHash('sha256').update(bytes).digest('hex')
    assert.equal(hash,pin[tier])
    assert.notEqual(hash,pin.sha256)
   }else assert.equal(bytes.length,0)
  }
 }
 const expectedConfig=JSON.parse(readFileSync(join(kit,'bindings.fragments.json')))
 assert.deepEqual(expectedConfig.fallback,config.fallback)
 assert.deepEqual(readFileSync(join(kit,'server/index.js')),readFileSync(join(legacy,'server/index.js')))
 for(const source of [legacy,'dist']){
  const dir=join(source,'client/_next/static')
  for(const f of readdirSync(dir,{recursive:true,withFileTypes:true})){
   if(!f.isFile()||f.name.endsWith('.map'))continue
   const path=join(f.parentPath,f.name)
   assert.deepEqual(readFileSync(join(kit,relative(source,path))),readFileSync(path))
  }
 }
 await go('old',false)
 await go('closed')
 assert.equal((await grant(0)).status,404)
 assert.deepEqual(await page(),[])
 const bucket=await mf.getR2Bucket('USERS_PRIVATE_FILE_R2',name)
 for(const obj of objects)await bucket.put(obj.path,readFileSync(join(root,obj.hash+'.webp')))
 await go('active')
 for(const i of [1,0])assert.equal((await grant(i)).status,200)
 assert.deepEqual(await page(),[])
 await publish()
 const all=await page()
 assert.equal(all.length,4)
 assert.deepEqual(await page('/en'),all)
 await verify(all,200)
 assert.equal((await grant(0,false)).status,200)
 const kept=await page()
 const removed=all.filter(u=>!kept.includes(u))
 assert.equal(kept.length,2)
 assert.equal(removed.length,2)
 assert.deepEqual(removed,all.slice(0,2))
 assert.deepEqual(kept,all.slice(2))
 await verify(removed,404);await verify(kept,200,2)
 await go('closed');await verify(all,404)
 await go('fallback')
 assert.equal((await grant(1)).status,404)
 assert.deepEqual(await page(),[]);await verify(all,404)
 await go('fallback',false)
 assert.deepEqual(await page(),[]);await verify(all,404)
 // In this controlled continuity probe there were NO intervening owner writes.
 await go('active')
 assert.deepEqual(await page(),kept)
 await verify(removed,404);await verify(kept,200,2)
 // Rehearse uncertain recovery separately and retire the previous generation.
 const next=id()
 vars.ECV_GALLERY_PREVIOUS=beforeEpoch;vars.ECV_GALLERY_EPOCH=next
 await go('closed');await verify(all,404)
 await go('active');assert.deepEqual(await page(),[]);await verify(all,404)
 assert.equal((await grant(1)).status,200)
 await publish()
 const fresh=await page()
 assert.equal(fresh.length,2)
 await verify(fresh,200,2);await verify(all,404)
 vars.ECV_GALLERY_PREVIOUS=next;vars.ECV_GALLERY_EPOCH=beforeEpoch
 await go('active');await verify(all,404);await verify(fresh,404)
})
