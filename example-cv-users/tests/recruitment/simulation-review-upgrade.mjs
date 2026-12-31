// Offline storage compatibility only. Signed identities and current duty/organization
// checks run separately in simulation-review.mjs against local PG.
import {test}from'node:test'
import assert from'node:assert/strict'
import {Miniflare,convertV4MiniflareOptions}from'miniflare'
import {mkdtempSync,readdirSync}from'node:fs'
import {resolve,join}from'node:path'
import {randomUUID as id}from'node:crypto'
import {tmpdir}from'node:os'
import {roomName,trialOrg,planStamp}from'../../lib/recruitment-review/trial.mjs'

test('original #334 → dedicated reviewer → old code → new code keeps separate decisions',async t=>{
 const prior=process.env.PRIOR_USERS_DIST
 assert.ok(prior)
 const dir=mkdtempSync(join(tmpdir(),'ecv-sim-review-'))
 const until=Date.now()+300000,owner=id(),staff=id(),judge=id()
 const base={org:trialOrg,owner,requests:2,cap:20,hold:10,mode:'simulated',until}
 const formal={...base,reviewer:staff}
 const trial={...base,simulatedReviewer:{id:judge,appointment:id(),expiresAt:until}}
 const common={compatibilityDate:'2026-08-15',compatibilityFlags:['nodejs_compat'],outboundService(){throw Error('EXTERNAL')}}
 const name='example-cv-users',className='EnterpriseMaterialTrial'
 let mf,plan
 async function start(directory,p){
  if(mf)await mf.dispose()
  plan=p
  const root=resolve(directory,'server')
  const names=readdirSync(root,{recursive:true}).filter(n=>n.endsWith('.js')&&n!=='index.js')
  mf=new Miniflare(convertV4MiniflareOptions({resourcePersistencePath:dir,cf:false,host:'127.0.0.1',port:0,workers:[
   {...common,name:'isolated-test',modules:true,bindings:{key:roomName},
    durableObjects:{TRIAL:{className,scriptName:name,useSQLite:true}},
    script:`export default {async fetch(request,env){
     const {actor,stamp,cmd}=await request.json()
     return Response.json(await env.TRIAL.getByName(env.key).run(actor,stamp,cmd,[9,10,11]))
    }}`},
   {...common,name,modulesRoot:root,durableObjects:{ECV_REVIEW_STATE:{className,useSQLite:true}},
    modules:['index.js',...names].map(f=>({type:'ESModule',path:resolve(root,f)})),
    bindings:{ECV_REVIEW_TRIAL:JSON.stringify(p),ECV_REVIEW_MODE:'private-v1',ECV_REVIEW_ORGS:trialOrg}}
  ]}))
  await mf.ready
 }
 t.after(async()=>{if(mf)await mf.dispose()})
 async function act(actor,action='status',s,expected=200){
  const cmd={org:trialOrg,op:'trialReview',action,...(s?{expected:s.version,stamp:s.stamp,confirmed:true}:{})}
  const r=await mf.dispatchFetch('https://local.invalid/',{method:'POST',body:JSON.stringify({actor,cmd,stamp:planStamp(plan)})})
  const result=await r.json()
  assert.equal(result.status,expected)
  return result.body
 }
 await start(prior,formal)
 const pending=await act(owner,'submit',await act(owner))
 const original=await act(staff,'grant',pending)
 assert.equal(original.state,'test_only')
 await start('dist',formal)
 assert.deepEqual(await act(staff),original)
 await start('dist',trial)
 assert.equal((await act(judge)).state,'unreviewed')
 await act(judge,'grant',pending,422)
 const approved=await act(judge,'grant',await act(owner,'submit',await act(owner)))
 assert.equal(approved.receipt.mode,'simulated')
 await start(prior,trial)
 await act(judge,'status',undefined,403)
 await start(prior,formal)
 assert.deepEqual(await act(staff),original)
 await start('dist',trial)
 assert.deepEqual((await act(judge)).receipt,approved.receipt)
 const revoked=await act(owner,'revokeReviewer',approved)
 await start(prior,formal)
 assert.deepEqual(await act(staff),original)
 await start('dist',trial)
 await act(judge,'status',undefined,403)
 assert.deepEqual((await act(owner)).receipt,revoked.receipt)
})
