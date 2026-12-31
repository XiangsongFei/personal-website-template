// No external network. Exercise the three exports with a shared local SQLite directory.
import test from 'node:test'
import assert from 'node:assert/strict'
import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
import {mkdtempSync,readdirSync,readFileSync}from'node:fs'
import {resolve,join}from'node:path'
import {randomUUID}from'node:crypto'
import {tmpdir}from'node:os'
import {roomName,trialOrg,planStamp,jobs}from'../../lib/recruitment-review/trial.mjs'

test('restore prior application without losing pilot status, prior holds, saved drafts or recovery namespace',async t=>{
 const kit=process.env.TRIAL_COMPAT
 assert.ok(kit)
 const delta=JSON.parse(readFileSync(join(kit,'bindings.fragments.json'),'utf8'))
 const dir=mkdtempSync(join(tmpdir(),'ecv-room-offline-'))
 const data={org:trialOrg,owner:randomUUID(),reviewer:randomUUID(),requests:1,cap:10,hold:10,mode:'simulated',until:Date.now()+300000}
 const common={compatibilityDate:'2026-08-15',compatibilityFlags:['nodejs_compat'],outboundService(){throw Error('EXTERNAL')}}
 const bindings=Object.fromEntries(delta.durable_objects.bindings.map(v=>[v.name,{className:v.class_name,useSQLite:true}]))
 assert.equal(bindings.ECV_REVIEW_STATE.className,'EnterpriseMaterialTrial')
 const name=delta.name
 let mf,stable
 async function start(mode){
  if(mf)await mf.dispose()
  const fallback=mode==='fallback'
  const root=resolve(fallback?kit:'dist','server'),entry=fallback?delta.main:'index.js'
  const files=readdirSync(root,{recursive:true}).filter(n=>n.endsWith('.js')&&n!==entry)
  mf=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:0,cf:false,resourcePersistencePath:dir,workers:[
   {...common,name:'local-check',modules:true,bindings:{key:roomName},
    durableObjects:{TRIAL:{className:'EnterpriseMaterialTrial',scriptName:name,useSQLite:true},
     RECOVERY:{className:'RecoveryState',scriptName:name,useSQLite:true}},
    script:`export default {async fetch(req,env){
     if(req.method==='GET')return Response.json(await env.RECOVERY.getByName('trial').rate('once',1,600000))
     const {actor,stamp,cmd}=await req.json()
     return Response.json(await env.TRIAL.getByName(env.key).run(actor,stamp,cmd,[9,10,11]))
    }}`},
   {...common,name,durableObjects:bindings,modulesRoot:root,
    modules:[entry,...files].map(f=>({type:'ESModule',path:join(root,f)})),
    bindings:{ECV_REVIEW_TRIAL:JSON.stringify(data),ECV_REVIEW_ORGS:trialOrg,ECV_REVIEW_MODE:mode==='closed'?'off':'private-v1'}}
  ]}))
  await mf.ready
  const ns=await mf.getDurableObjectNamespace('ECV_REVIEW_STATE',name)
  const key=ns.idFromName(roomName).toString()
  assert.equal(await(await mf.dispatchFetch('https://check.invalid/')).json(),!stable)
  stable??=key
  assert.equal(key,stable)
 }
 t.after(async()=>{if(mf)await mf.dispose()})
 const call=async(cmd,actor=data.owner,expected=200)=>{
  const r=await mf.dispatchFetch('https://check.invalid/',{method:'POST',body:JSON.stringify({actor,stamp:planStamp(data),cmd:{org:trialOrg,...cmd}})})
  const result=await r.json()
  assert.equal(result.status,expected)
  return result.body
 }
 await start('closed')
 const read={op:'trialReview',action:'status'}
 await call(read,data.owner,403)
 await start('active')
 const {stamp}=await call(read)
 await call({...read,stamp,action:'submit',confirmed:true,expected:0})
 await call({...read,stamp,action:'grant',confirmed:true,expected:1},data.reviewer)
 const cmd={op:'reviewMaterial',request:randomUUID(),task:'JD_GENERATE',language:'en',job:jobs[0].id,version:1,expected:0,action:'generate'}
 const g=await call(cmd)
 const doc=await call({...cmd,action:'save',proposal:g.proposal,text:g.suggestion,request:randomUUID()})
 await start('fallback')
 await call(read,data.owner,404)
 await call(cmd,data.owner,404)
 await start('active')
 assert.equal((await call({...cmd,request:randomUUID(),action:'load'})).text,doc.text)
 await call({...cmd,expected:1,request:randomUUID()},data.owner,429)
 const report=await call(read,data.reviewer)
 assert.equal(report.usage.outstanding,10)
 assert.equal(report.prior.heldNanoUSD,3544528000)
 await call({...read,stamp,action:'stop',confirmed:true,expected:2},data.reviewer)
 await start('fallback')
 await start('active')
 await call(cmd,data.owner,403)
})
