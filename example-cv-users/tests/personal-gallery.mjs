// Local build, private synthetic fixtures only. No real objects or accounts.
import {request as http}from'node:http'
import {test}from'node:test'
import assert from'node:assert/strict'
import {randomUUID as id,createHash}from'node:crypto'
import {readFileSync,readdirSync,mkdtempSync}from'node:fs'
import {join,resolve}from'node:path'
import {tmpdir}from'node:os'
import {Miniflare,convertV4MiniflareOptions}from'miniflare'
import {textSections}from'../lib/editor/resume-text.ts'
import {sampleText}from'../scripts/s47/full-text.mjs'
import {derivePersonal}from'../lib/assets/private-derivatives.mjs'
import {personalKey,pilotSites}from'../lib/assets/gallery-pilots.mjs'
import {fixturePng,fixtureReplacementPng}from'./fixtures/private-assets.mjs'
import sharp from'sharp'
const sha=b=>createHash('sha256').update(b).digest('hex')
const permit=slug=>({site:id(),ownerDigest:sha(id()),epoch:id(),manifest:id(),origin:'https://sites.example-cv.com/'+slug,
 enabled:true,expiresAt:Date.now()+600000})
const common={compatibilityDate:'2026-08-15',compatibilityFlags:['nodejs_compat'],
 outboundService(){throw Error('NO_NETWORK')}}

test('operator permits do not expand the private list or accept duplicate roots',()=>{
 const a=permit('orchard'),b=permit('snowfall')
 const profile=rows=>pilotSites({ECV_GALLERY_STATE:{idFromName(){}},ECV_FILE_WORKSPACE:'private-pilot-v1',
  USERS_PRIVATE_FILE_R2:{get(){},put(){}},ECV_GALLERY_SITES:JSON.stringify(rows),ECV_FILE_TEST_DIGEST:[a,b].map(x=>x.ownerDigest).join(',')})
 assert.equal(profile([a,b]).length,2)
 assert.deepEqual(profile([a,{...b,origin:a.origin}]),[])
 assert.deepEqual(profile([a,{...b,site:a.site}]),[])
 assert.deepEqual(profile([a,permit('unlisted')]),[])
 assert.deepEqual(profile([{...a,previous:a.epoch}]),[])
})

test('server renderer derives a separate metadata-free thumbnail and detailed image',async()=>{
 const profile=permit('paintings'),files=new Map()
 const bucket={put:async(k,b)=>files.set(k,b),get:async k=>new Blob([files.get(k)])}
 for(const bytes of [fixturePng,fixtureReplacementPng,await sharp({create:{width:1600,height:1067,channels:4,background:{r:255,g:0,b:0,alpha:0}}}).png().toBuffer()]){
  const png=await sharp(bytes).png({compressionLevel:8}).toBuffer()
  // Test fixture re-encoding may contain a density chunk. Use the production subset only.
  const parts=[png.slice(0,8)]
  for(let i=8;i<png.length;){const j=i+12+png.readUInt32BE(i);if(png.toString('ascii',i+4,i+8)!=='pHYs')parts.push(png.slice(i,j));i=j}
  const src=Buffer.concat(parts),t=performance.now()
  const out=await derivePersonal(bucket,profile,'image',src,sha(src))
  const expected=await sharp(src).flatten({background:'white'}).removeAlpha().raw().toBuffer({resolveWithObject:true})
  for(const tier of ['thumb','detail']){
   const bytes=files.get(personalKey(profile,out[tier]))
   assert.notEqual(sha(bytes),sha(src))
   const {data,info}=await sharp(bytes).raw().toBuffer({resolveWithObject:true})
   assert.equal(info.width,Math.min(expected.info.width,tier==='thumb'?640:1600))
   if(tier==='detail')assert.equal(sha(data),sha(expected.data))
  }
  console.log('PNG',expected.info.width,expected.info.height,Math.round(performance.now()-t),'ms')
 }
 await assert.rejects(derivePersonal(bucket,profile,'image',fixturePng,sha('different')))
 await assert.rejects(derivePersonal(bucket,{...profile,enabled:false},'avatar',fixturePng,sha(fixturePng)))
})

test('compiled multi-site S5 and native consent object, stop, restart and recovery epoch',async t=>{
 const root=mkdtempSync(join(tmpdir(),'personal-portfolio-')),server=resolve('dist/server')
 const profiles=[permit('orchard'),permit('snowfall')]
 const subjects=profiles.map(profile=>{
  const sections=Object.fromEntries(textSections.map(k=>[k,null]))
  sections.profile=sampleText('profile');sections.projects=sampleText('projects')
  const projects=sections.projects.entries,slot='project:'+projects[0].id
  return {profile,sections,projects,slot,refs:{avatar:id(),[slot]:id()},revision:0,version:0,snapshotId:id()}
 })
 const reader=async request=>{
  const {origin}=await request.json()
  const owner=subjects.find(s=>s.profile.origin===origin)
  if(!owner||owner.stopped)return new Response(null,{status:404})
  const {profile:{site},sections,snapshotId,version}=owner
  return Response.json({origin,siteId:site,snapshotId,publicationRevision:version,references:[],snapshot:{
   basis:{siteId:site,introduction:0,sections:Object.fromEntries(textSections.map(k=>[k,sections[k]?1:0])),appearance:0,methodPairs:0,files:0},
   material:{introduction:{schema_version:1,entries:[]},sections,appearance:null,methodPairs:[],files:[]}}})
 }
 let mf,clients,bucket,visitor
 const start=async()=>{
  if(mf)await mf.dispose()
  const list=readdirSync(server,{recursive:true}).filter(t=>t.endsWith('.js')&&t!=='index.js')
  const users={...common,name:'owners',modulesRoot:server,modules:['index.js',...list].map(f=>({type:'ESModule',path:resolve(server,f)})),
   bindings:{ECV_FILE_WORKSPACE:'private-pilot-v1',ECV_FILE_TEST_DIGEST:profiles.map(p=>p.ownerDigest).join(','),ECV_GALLERY_SITES:JSON.stringify(profiles)},
   r2Buckets:{USERS_PRIVATE_FILE_R2:'local-bucket'},durableObjects:{ECV_GALLERY_STATE:{className:'PortfolioGrants',useSQLite:true}}}
  const view={...common,name:'public',modules:true,script:readFileSync('.runtime/s5-visitor/index.js','utf8'),
   bindings:{SITE_VISIBILITY:'self-publish-v1',SITE_MEDIA_ORIGINS:JSON.stringify(profiles.map(p=>p.origin))},
   serviceBindings:{SITE_READER:reader,SITE_MEDIA:{name:'owners',entrypoint:'PortfolioRead'}}}
  mf=new Miniflare(convertV4MiniflareOptions({cf:false,host:'127.0.0.1',port:0,resourcePersistencePath:root,workers:[view,users]}))
  await mf.ready
  const ns=await mf.getDurableObjectNamespace('ECV_GALLERY_STATE','owners')
  clients=profiles.map(p=>ns.get(ns.idFromName('portfolio/v1/'+p.site)))
  bucket=await mf.getR2Bucket('USERS_PRIVATE_FILE_R2','owners')
  const local=await mf.ready
  visitor={fetch:url=>new Promise((ok,fail)=>{
   const req=http(local,{headers:{host:new URL(url).host,'MF-Original-URL':url,accept:'text/html'}},res=>{
    const chunks=[]
    res.on('data',chunk=>chunks.push(chunk));res.on('error',fail)
    res.on('end',()=>ok(new Response(Buffer.concat(chunks),{status:res.statusCode,headers:res.headers})))
   })
   req.on('error',fail);req.end()
  })}
 }
 await start()
 t.after(()=>mf.dispose())
 const post=async(i,op,fields)=>clients[i].fetch('https://media.internal/'+op,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({site:profiles[i].site,...fields})})
 const grant=async(i,slot,decision)=>{
  const p=subjects[i],kind=slot==='avatar'?'avatar':'image',src=i?fixtureReplacementPng:fixturePng
  const projection=decision?await derivePersonal(bucket,p.profile,kind,src,sha(src)):undefined
  const r=await post(i,'owner-choice',{revision:++p.revision,current:p.refs[slot],decision,slot,projection})
  assert.equal(r.status,200)
 }
 const publish=async i=>{
  const p=subjects[i],requestId=id()
  assert.equal((await post(i,'prepare',{requestId,version:p.version,refs:p.refs})).status,200)
  p.snapshotId=id()
  assert.equal((await post(i,'commit',{action:'publish',refs:p.refs,receipt:{site_id:p.profile.site,requestId,changed:true,pointer:{revision:++p.version,snapshotId:p.snapshotId}}})).status,200)
 }
 const list=async(i,language='')=>{
  const r=await visitor.fetch(profiles[i].origin+language,{headers:{accept:'text/html'}})
  assert.equal(r.status,200)
  return [...(await r.text()).matchAll(/(?:src|href)="([^"]+\.png)"/gu)].map(m=>m[1])
 }
 const check=async(url,status=404)=>{
  const r=await visitor.fetch(url)
  assert.equal(r.status,status)
  assert.match(r.headers.get('cache-control'),/no-store/)
  const bytes=Buffer.from(await r.arrayBuffer())
  if(status===404)assert.equal(bytes.length,0)
  else{assert.equal(r.headers.get('content-type'),'image/png');assert.equal((await sharp(bytes).metadata()).format,'png')}
 }
 for(const [i,s]of subjects.entries()){
  await publish(i)
  await grant(i,s.slot,true)
  if(i===0)await grant(0,'avatar',true)
  assert.deepEqual(await list(i),[])
  await publish(i)
  const links=await list(i)
  assert.equal(links.length,i===0?3:2)
  assert.deepEqual(await list(i,'/en'),links)
  for(const u of links)await check(u,200)
  s.links=links
 }
 const [a,b]=subjects
 await check(a.links[2].replace(a.profile.origin,b.profile.origin))
 await grant(0,a.slot,false);await check(a.links[2]);await check(a.links[0],200);await check(b.links[0],200)
 await start()
 await check(a.links[2]);await check(b.links[1],200)
 a.stopped=true
 await check(a.links[0]);a.stopped=false
 b.profile.enabled=false;await start()
 await check(b.links[0]);await check(a.links[0],200)
 b.profile.enabled=true;b.profile.expiresAt=Date.now()-1;await start()
 await check(b.links[0])
 a.profile.previous=a.profile.epoch;a.profile.epoch=id()
 await start();await check(a.links[0])
 ;[a.profile.epoch,a.profile.previous]=[a.profile.previous,a.profile.epoch]
 await start();await check(a.links[0])
})
