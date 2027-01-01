// Source-level Worker/S5 checks. Separate process; no deploy or production account.
import {randomUUID as id,createHash} from 'node:crypto'
import {registerHooks} from 'node:module'
import {readFileSync} from 'node:fs'
import {extname} from 'node:path'
import assert from 'node:assert/strict'
import test from 'node:test'

async function modules(){
 const hook=registerHooks({resolve(name,context,next){
  if(!context.parentURL?.startsWith(new URL("../../",import.meta.url).href)||context.parentURL.includes("/node_modules/"))return next(name,context)
  // Mirror the two Vite inline CSS imports in the real public page module.
  if(name.endsWith('.css?inline')){
   const css=readFileSync(new URL(name,context.parentURL),'utf8')
   return {url:'data:text/javascript,'+encodeURIComponent('export default '+JSON.stringify(css)),shortCircuit:true}
  }
  return next(name.startsWith('.')&&!extname(name)?name+'.ts':name,context)
 }})
 const original=Object.getOwnPropertyDescriptor(globalThis,'__ECV_LIVE_ONLY__')
 try{
  // Use exactly the live branch selected by vite.config.ts.
  Object.defineProperty(globalThis,'__ECV_LIVE_ONLY__',{value:true,configurable:true})
  return await Promise.all([
   import('../../lib/site/private-owner.ts'),import('../../lib/config.ts'),
   import('../../scripts/s5/media.ts'),import('../../lib/assets/gallery-pilots.mjs'),
   import('../../lib/assets/consent-state.mjs'),import('../../lib/assets/native-binding.mjs')
  ])
 }finally{
  hook.deregister()
  if(original)Object.defineProperty(globalThis,'__ECV_LIVE_ONLY__',original)
  else delete globalThis.__ECV_LIVE_ONLY__
 }
}
const [{accountFiles},{TARGET},{mediaHost,imageRequest,displayFiles},
 {pilotSites,personalAction},{transition},{nativeService}]=await modules()
const digest=uid=>createHash('sha256').update('file-pilot-v1:'+uid).digest('hex')
function setup(){
 const ids=Array.from({length:6},()=>id())
 const rows=ids.map((uid,i)=>({ownerDigest:digest(uid),site:id(),epoch:id(),manifest:id(),
  origin:'https://sites.example-cv.com/studio-'+i,verified:true,optIn:true,
  enabled:false,expiresAt:Date.now()+600000}))
 const env={USERS_MODE:'production',USERS_PROJECT_REF:TARGET,USERS_RECRUITMENT_STAGES:'8,9,10,11,12,13',
  USERS_S5_SITE_MODE:'workspace-v1',USERS_S5_PUBLISH_MODE:'self-publish-v1',
  USERS_OWNER_FILE_MANAGED_MODE:'v41-native-r2-v1',USERS_PRIVATE_FILE_R2:{get(){},put(){}},
  ECV_FILE_WORKSPACE:'private-pilot-v1',ECV_FILE_TEST_DIGEST:ids.slice(0,3).map(digest).join(','),
  ECV_GALLERY_SITES:JSON.stringify(rows.slice(0,3)),
  ECV_GALLERY_STATE:{idFromName:value=>value,get:key=>key},
  ECV_VERIFIED_PHOTO_OWNER:JSON.stringify(rows[3])}
 return {env,ids,rows}
}

test('a fifth explicit identity leaves the first four unchanged; opt-out closes just that identity',async()=>{
 const {env,ids,rows}=setup()
 const access=e=>Promise.all(ids.map(uid=>accountFiles(e,uid)))
 const four=[true,true,true,true,false,false]
 assert.deepEqual(await access(env),four)
 const fifth=patch=>({...env,ECV_FIFTH_PHOTO_OWNER:JSON.stringify({...rows[4],...patch})})
 for(const invalid of [{verified:false},{optIn:false},{expiresAt:1},{ownerDigest:rows[0].ownerDigest},
  {ownerDigest:rows[3].ownerDigest},{site:rows[3].site},{origin:rows[3].origin},{epoch:rows[3].epoch},
  {manifest:rows[3].manifest},{site:rows[1].site},{previous:rows[4].epoch}]){
  assert.deepEqual(await access(fifth(invalid)),four)
  assert.deepEqual(pilotSites(fifth(invalid)),rows.slice(0,4))
 }
 assert.deepEqual(await access({...env,ECV_FIFTH_PHOTO_OWNER:'{'}),four)
 const active=fifth({})
 assert.deepEqual(await access(active),[true,true,true,true,true,false])
 assert.deepEqual(await access({...active,ECV_FILE_TEST_DIGEST:undefined}),ids.map(()=>false))
 assert.deepEqual(await access({...active,ECV_VERIFIED_PHOTO_OWNER:undefined}),[true,true,true,false,true,false])
 assert.deepEqual(pilotSites(active),rows.slice(0,5))
 assert.equal(personalAction(pilotSites(active)[4],'prepare',{}),'text-only')
 assert.equal(nativeService(active,rows[5].site),undefined)
 assert.equal(new Set(rows.slice(0,5).map(row=>nativeService(active,row.site))).size,5)
})

test('S5 accepts only the five listed roots and honors independent publication and revocation',async()=>{
 const {env,rows}=setup()
 env.ECV_FIFTH_PHOTO_OWNER=JSON.stringify({...rows[4],enabled:true})
 const fifth=pilotSites(env)[4]
 assert.equal(fifth.enabled,true)
 const state={revision:0,version:0,live:{},pending:{},grants:{}}
 const projects=[id(),id()],slot='project:'+projects[1]
 const refs={avatar:id(),[slot]:id()}
 function publish(){
  const requestId=id()
  transition(state,'prepare',{requestId,version:state.version,refs},id)
  transition(state,'commit',{site:fifth.site,action:'publish',refs,receipt:{site_id:fifth.site,
   requestId,changed:true,pointer:{revision:state.version+1,snapshotId:id()}}},id)
 }
 const service={fetch:async()=>Response.json({revision:state.version,snapshot:state.snapshot,
  images:Object.entries(state.live).map(([slot,row])=>({slot,handle:row.handle,format:'png'}))})}
 const host={SITE_MEDIA:service,SITE_MEDIA_ORIGINS:JSON.stringify(rows.slice(0,5).map(row=>row.origin))}
 for(const [i,row]of rows.entries()){
  const img=imageRequest(new Request(row.origin+'/images/'+id()+'.thumb.png'),host)
  assert.equal(img?.origin,i===5?undefined:row.origin)
  assert.equal(mediaHost(host,row.origin),i===5?undefined:service)
 }
 assert.equal(mediaHost({...host,SITE_MEDIA_ORIGINS:JSON.stringify(rows.map(r=>r.origin))},rows[5].origin),undefined)
 const files=()=>displayFiles(service,{revision:state.version,snapshot:state.snapshot,projects,site:fifth.site,
  origin:fifth.origin},AbortSignal.timeout(1000))
 const choose=(key,decision)=>transition(state,'owner-choice',{slot:key,decision,current:refs[key],revision:1},id)
 publish()
 assert.deepEqual(await files(),[])
 choose('avatar',true);choose(slot,true)
 assert.deepEqual(await files(),[])
 publish()
 const displayed=await files()
 assert.equal(displayed.length,2)
 const project=displayed.find(row=>row.slot==='project')
 assert.equal(project.projectIndex,1)
 assert.match(project.detail,/\.detail\.png$/)
 choose('avatar',false)
 assert.deepEqual(await files(),[project])
 transition(state,'reference',{slot,current:id(),revision:2},id)
 assert.deepEqual(await files(),[])
 transition(state,'restore',{},id);publish()
 assert.deepEqual(await files(),[])
})
