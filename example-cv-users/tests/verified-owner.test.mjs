import assert from 'node:assert/strict'
import {randomUUID as id,createHash} from 'node:crypto'
import test from 'node:test'
import {inFilePilot} from '../lib/site/file-pilot.ts'
import {verifiedOwner,pilotSites} from '../lib/assets/gallery-pilots.mjs'
import {transition} from '../lib/assets/consent-state.mjs'
import {reissuePhoto} from '../lib/assets/reissue.mjs'
const digest=()=>createHash('sha256').update(id()).digest('hex')
const row=label=>({site:id(),ownerDigest:digest(),epoch:id(),manifest:id(),origin:'https://sites.example-cv.com/'+label,
 enabled:true,expiresAt:Date.now()+360000})
test('the verified fourth owner does not change the three private pilot entries',()=>{
 const rows=['orchard','meadow','river'].map(row)
 const owner={...row('extra'),verified:true,optIn:true}
 const env={ECV_GALLERY_STATE:{idFromName(){}},ECV_FILE_WORKSPACE:'private-pilot-v1',
  USERS_PRIVATE_FILE_R2:{get(){},put(){}},ECV_FILE_TEST_DIGEST:rows.map(v=>v.ownerDigest).join(','),
  ECV_GALLERY_SITES:JSON.stringify(rows)}
 assert.deepEqual(pilotSites(env),rows)
 assert.equal(verifiedOwner(env),undefined)
 assert.equal(inFilePilot(env.ECV_FILE_TEST_DIGEST,owner.ownerDigest),false)
 const option=patch=>({...env,ECV_VERIFIED_PHOTO_OWNER:JSON.stringify({...owner,...patch})})
 assert.deepEqual(pilotSites(option({})),[...rows,owner])
 assert.deepEqual(verifiedOwner(option({})),owner)
 for(const patch of [{verified:false},{optIn:false},{expiresAt:1},{ownerDigest:rows[1].ownerDigest},
  {site:rows[2].site},{origin:rows[0].origin},{origin:'https://invalid.example'}, {site:'invalid'}, {epoch:owner.epoch,previous:owner.epoch}]){
  assert.deepEqual(pilotSites(option(patch)),rows)
  assert.equal(verifiedOwner(option(patch)),undefined)
 }
 assert.equal(verifiedOwner({...option({}),ECV_FILE_TEST_DIGEST:env.ECV_FILE_TEST_DIGEST+','+owner.ownerDigest}),undefined)
 assert.equal(verifiedOwner({...option({}),ECV_FILE_TEST_DIGEST:undefined}),undefined)
 assert.equal(verifiedOwner({...option({}),ECV_MEDIA_PILOT_SITE:owner.site}),undefined)
})

function fixture(){
 const profile=row('synthetic-trial')
 const {site,epoch,manifest,origin}=profile
 const projects=Array.from({length:10},()=>id())
 const refs=Object.fromEntries(projects.map(key=>['project:'+key,id()]))
 const snapshot=id(),requestId=id()
 const state={epoch,manifest,revision:0,version:0,grants:{},live:{},pending:{},assets:{}}
 for(const [slot,current] of Object.entries(refs)){
  state.assets[current]={sha256:digest(),kind:'image'}
  transition(state,'owner-choice',{slot,current,revision:1,decision:true},id)
 }
 transition(state,'prepare',{requestId,refs,version:0},id)
 transition(state,'commit',{action:'publish',site,refs,receipt:{requestId,site_id:site,changed:true,pointer:{revision:1,snapshotId:snapshot}}},id)
 const slot='project:'+projects[5],current=refs[slot],removed=state.live[slot].handle
 const permit={site,origin,epoch,manifest,version:1,snapshot,project:projects[5],asset:current,sha256:state.assets[current].sha256,
  approval:id(),revokedSyntheticOnly:true,expiresAt:profile.expiresAt}
 const env={ECV_MEDIA_TRANSFER:'synthetic-v1',ECV_GALLERY_ACTIVE:'yes',ECV_GALLERY_END:String(profile.expiresAt),
  ECV_MEDIA_PILOT_SITE:site,ECV_GALLERY_EPOCH:epoch,ECV_GALLERY_MANIFEST:manifest,ECV_GALLERY_ORIGIN:origin,
  ECV_GALLERY_REISSUE:JSON.stringify(permit)}
 const act=(decision,reissue,settings=env)=>{
  const q={decision,slot,current,site,revision:1,reissue}
  const out=transition(state,'owner-choice',q,id)
  return reissuePhoto(settings,state,q,out,id)
 }
 assert.equal(act(null).reissue,undefined)
 act(false)
 return {act,state,slot,removed,env,permit}
}
test('regrant alone stays private, separate consent renews one URL and retains all nine others',()=>{
 const {act,state,slot,removed}=fixture()
 const keep=structuredClone(state.live),version=state.version,snapshot=state.snapshot
 assert.equal(Object.keys(keep).length,9)
 assert.equal(act(null).visible,undefined)
 const first=act(true)
 assert.equal(first.visible,undefined)
 assert.ok(first.reissue)
 assert.equal(act(null).reissue,first.reissue)
 assert.deepEqual(state.live,keep)
 assert.equal(act(true,first.reissue).visible,first.granted)
 assert.equal(Object.keys(state.live).length,10)
 const renewed=state.live[slot].handle
 assert.notEqual(renewed,removed)
 assert.equal(state.version,version)
 assert.equal(state.snapshot,snapshot)
 for(const [k,v] of Object.entries(keep))assert.deepEqual(state.live[k],v)
 assert.throws(()=>act(true,first.reissue),/REISSUE_UNAVAILABLE/)
 assert.equal(state.live[slot].handle,renewed)
 act(false)
 assert.equal(act(true).reissue,undefined)
 assert.deepEqual(state.live,keep)
})
test('closed, expired, stale or mismatched approval cannot promote a grant',()=>{
 const {act,env,permit,state,slot}=fixture()
 const a=act(true)
 for(const patch of [{version:2},{snapshot:id()},{manifest:id()},{site:id()},{asset:id()},{approval:id()},
  {epoch:id()},{project:id()},{origin:'https://invalid.example'},{sha256:digest()},{expiresAt:0},{revokedSyntheticOnly:false}]){
  const settings={...env,ECV_GALLERY_REISSUE:JSON.stringify({...permit,...patch})}
  assert.throws(()=>act(true,a.reissue,settings),/REISSUE_UNAVAILABLE/)
 }
 for(const patch of [{ECV_GALLERY_ACTIVE:'no'},{ECV_MEDIA_TRANSFER:'derive-v1'},{ECV_GALLERY_END:'1'}]){
  assert.throws(()=>act(true,a.reissue,{...env,...patch}),/REISSUE_UNAVAILABLE/)
 }
 act(false)
 assert.throws(()=>act(true,a.reissue),/REISSUE_UNAVAILABLE/)
 assert.equal(state.live[slot],undefined)
 assert.equal(Object.keys(state.live).length,9)
})

test('two separate edge locations, nine unchanged pairs and two fresh URLs',async()=>{
 const {compareReissue}=await import('../scripts/showcase/reissue-edges.mjs')
 const textHash=digest(),target=digest()
 const paths=Array.from({length:22},()=>({pathHash:digest(),contentHash:digest()}))
 const groups=['CDG','SEA'].map(pop=>{
  const stage=after=>{
   const report=(items,status)=>({region:pop,target,ok:true,result:items.map(item=>({...item,
    at:new Date(after?2000:1000).toISOString(),bytes:status===200?35:0,status,cache:'BYPASS',pop,ok:true}))})
   return {textHash,visible:report(paths.slice(0,after?20:18),200),retired:report(paths.slice(-2),404)}
  }
  return {before:stage(false),after:stage(true)}
 })
 assert.equal(compareReissue(groups).regions,2)
 for(const patch of [g=>{g.after.textHash=digest()},g=>{g.after.visible.result[2].contentHash=digest()},
  g=>{g.after.visible.result[19].pathHash=paths[20].pathHash},g=>{g.before.retired.result[0].bytes=7},
  g=>{g.before.retired.result[0].cache='HIT'},g=>{g.before.visible.result[0].pop='SEA'}]){
  const bad=structuredClone(groups);patch(bad[0]);assert.throws(()=>compareReissue(bad))
 }
})
