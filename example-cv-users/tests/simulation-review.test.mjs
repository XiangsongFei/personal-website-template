import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID as id,createHash} from 'node:crypto'
import {createTrialStore}from'../lib/recruitment-review/trial-engine.mjs'
import {configuredTrial,roleOf,trialOrg as org,validateTrial,planStamp,jobs}from'../lib/recruitment-review/trial.mjs'
import {trialGateway,trialCommand,trialMember}from'../lib/recruitment-review/trial-gateway.mjs'
import {decide}from'../scripts/trial/native.mjs'

function plan(){
 const until=Date.now()+600000
 return {org,owner:id(),hr:id(),simulatedReviewer:{id:id(),appointment:id(),expiresAt:until-10000},
  until,mode:'simulated',hold:1,cap:25,requests:25}
}
function store(t){
 const db=new DatabaseSync(':memory:')
 t.after(()=>db.close())
 const storage={sql:{exec:(s,...values)=>({toArray:()=>db.prepare(s).all(...values)})},
  transactionSync(fn){
   db.exec('BEGIN IMMEDIATE')
   try{const v=fn();db.exec('COMMIT');return v}
   catch(e){db.exec('ROLLBACK');throw e}
  },async sync(){assert.equal(db.isTransaction,false)}}
 let invoke=createTrialStore(storage)
 const call=(p,actor,action,s,more={})=>invoke(p,actor,{op:'trialReview',org,action,...(s?{expected:s.version,stamp:s.stamp,confirmed:true}:{}),...more},[9,10,11],()=>{throw Error('NO_PROVIDER')})
 return {call,db,restart:()=>{invoke=createTrialStore(storage)}}
}
test('opt in only with distinct synthetic identities and a bounded appointment; old stamp stays byte-identical',()=>{
 const p=plan(),{simulatedReviewer:r,...base}=p
 const old={...base,reviewer:r.id}
 assert.equal(validateTrial(old),true)
 assert.equal(planStamp(old),JSON.stringify([org,p.owner,p.hr,r.id,p.until,p.mode,p.requests,p.cap,p.hold,null,null]))
 assert.equal(roleOf(old,r.id),'review')
 assert.equal(configuredTrial({}),null)
 assert.equal(validateTrial(p),true)
 assert.notEqual(planStamp(p),planStamp(old))
 assert.equal(roleOf(p,r.id),'simulation_review')
 for(const v of [{...p,reviewer:id()},{...p,mode:'provider'},base,
  ...[{id:p.owner},{id:p.hr},{id:p.org},{id:'invalid'},{id:r.appointment},{expiresAt:0},{expiresAt:p.until+1},{extra:true}].map(x=>({...p,simulatedReviewer:{...r,...x}}))]){
  assert.equal(validateTrial(v),false)
 }
})
test('reviewer is not staff, cannot edit, submit or inspect other data, and has an independent receipt',async t=>{
 const p=plan(),actor=p.simulatedReviewer.id,{db,call,restart}=store(t)
 const first=(await call(p,actor,'status')).body
 assert.equal(first.state,'unreviewed')
 assert.equal((await call(p,actor,'grant',first)).status,409)
 assert.equal((await call(p,actor,'submit',first)).status,403)
 const submitted=(await call(p,p.owner,'submit',first)).body
 for(const who of [p.owner,p.hr,id()])assert.equal((await call(p,who,'grant',submitted)).status,403)
 assert.equal((await call(p,actor,'grant',submitted,{confirmed:false})).status,422)
 assert.equal((await call(p,actor,'grant',submitted,{org:id()})).status,403)
 assert.equal((await call(p,actor,'grant',submitted,{stamp:'stale'})).status,422)
 const results=await Promise.all(['grant','decline'].map(x=>call(p,actor,x,submitted)))
 assert.deepEqual(results.map(x=>x.status),[200,409])
 const approved=results[0].body
 assert.equal(approved.certified,false)
 assert.equal(approved.state,'test_only')
 assert.equal(approved.receipt.action,'grant')
 assert.equal(approved.receipt.mode,'simulated')
 assert.equal(approved.receipt.version,approved.version)
 assert.ok(approved.receipt.id)
 assert.ok(!JSON.stringify(approved).includes(actor))
 for(const key of ['usage','prior','card','jobs','cap','hold','requests','history','source','text'])assert.equal(Object.hasOwn(approved,key),false,key)
 restart()
 assert.deepEqual((await call(p,actor,'status')).body.receipt,approved.receipt)
 const draft={op:'reviewMaterial',job:jobs[0].id,version:1,request:id(),task:'JD_GENERATE',action:'load',language:'zh',expected:0}
 assert.equal((await call(p,actor,'load',null,draft)).status,403)
 assert.equal((await call(p,p.owner,'load',null,draft)).status,200)
 const stopped=(await call(p,actor,'stop',approved)).body
 assert.equal(stopped.state,'stopped')
 assert.notEqual(stopped.receipt.id,approved.receipt.id)
 assert.equal((await call(p,p.owner,'load',null,draft)).status,403)
 const next=(await call(p,p.owner,'submit',stopped)).body
 assert.equal((await call(p,actor,'decline',next)).body.state,'declined')
 assert.equal(db.prepare('SELECT count(*) n FROM decisions').get().n,0)
 assert.equal(db.prepare('SELECT count(*) n FROM calls').get().n,0)
})
test('expiry, explicit revocation, restart, reappointment and cross-mode separation',async t=>{
 const p=plan(),actor=p.simulatedReviewer.id,{call,restart}=store(t)
 const {simulatedReviewer:r,...base}=p
 const api=who=>async cmd=>{
  const res=await call(p,who,cmd.action,null,cmd)
  assert.equal(res.status,200)
  return res.body
 }
 const state=await decide(api(p.owner),p,'status')
 const apply=await decide(api(p.owner),p,'submit','submit@'+state.version+'@'+state.stamp)
 const granted=await decide(api(actor),p,'grant','grant@'+apply.version+'@'+apply.stamp)
 const old={...base,reviewer:actor}
 assert.equal((await call(old,actor,'status')).body.state,'unreviewed')
 assert.equal((await call(old,actor,'grant',apply)).status,422)
 const real={...old,mode:'provider',rate:{model:'gpt-6.2-sol',priceId:'mock',inputRate:1,outputRate:1,maxInput:10,maxOutput:5},
  hold:15,funding:{ticket:id(),exclusive:true,verifiedPrices:true,openingCalls:32,openingHeld:3544528000,approvedTotal:3544528025}}
 assert.equal(validateTrial(real),true)
 assert.equal((await call(real,actor,'status')).body.state,'unreviewed')
 assert.equal((await call(real,actor,'grant',apply)).status,422)
 assert.equal((await call({...real,simulatedReviewer:r},actor,'status')).status,403)
 t.mock.timers.enable({apis:['Date'],now:r.expiresAt-1})
 assert.equal((await call(p,actor,'status')).status,200)
 t.mock.timers.tick(1)
 assert.equal((await call(p,actor,'status')).status,403)
 assert.equal((await call(p,p.owner,'load',null,{op:'reviewMaterial',job:jobs[0].id,version:1,request:id(),task:'JD_GENERATE',language:'zh',expected:0})).status,403)
 t.mock.timers.reset()
 const revoked=await decide(api(p.owner),p,'revokeReviewer','revokeReviewer@'+granted.version+'@'+granted.stamp)
 assert.equal(revoked.receipt.action,'revokeReviewer')
 restart()
 assert.equal((await call(p,actor,'status')).status,403)
 assert.equal((await call(p,p.owner,'submit',revoked)).status,403)
 const renewed={...p,simulatedReviewer:{...r,appointment:id()}}
 const fresh=(await call(renewed,p.owner,'status')).body
 assert.equal(fresh.state,'unreviewed')
 assert.equal((await call(renewed,actor,'grant',apply)).status,422)
 assert.equal((await call(renewed,p.owner,'submit',fresh)).status,200)
 assert.equal((await call(p,actor,'status')).status,403)
})
test('test reviewer confined to trialReview on the signed gateway',async()=>{
 const p=plan(),actor=p.simulatedReviewer.id
 const cmd={op:'trialReview',org,action:'status'}
 let calls=0
 const env={ECV_REVIEW_MODE:'private-v1',ECV_REVIEW_ORGS:org,ECV_REVIEW_TRIAL:JSON.stringify(p),
  ECV_REVIEW_STATE:{getByName:()=>({run:async()=>{calls++;return {status:200,body:{}}}})}}
 const lookup=async q=>{
  if(q.op==='modules')return {stages:[9,11],duty:null}
  assert.deepEqual(q,{op:'simReviewerScope',reviewer:actor})
  return {actorClear:true,reviewerClear:true}
 }
 assert.equal(trialMember(env,actor),true)
 for(const op of ['modules','approve','reviewQueue','inspect','browse','jobs','propose','reviewMaterial','receipt']){
  assert.ok(trialCommand(env,actor,{op}))
  assert.equal((await trialGateway(env,actor,{op,org},lookup)).status,403)
 }
 assert.equal((await trialGateway({...env,ECV_REVIEW_MODE:'off'},actor,cmd,lookup)).status,404)
 for(const response of [{},{actorClear:false,reviewerClear:true},{actorClear:true,reviewerClear:false}]){
  assert.equal((await trialGateway(env,actor,cmd,async q=>q.op==='modules'?lookup(q):response)).status,403)
 }
 assert.equal(calls,0)
 assert.equal((await trialGateway(env,actor,cmd,lookup)).status,200)
 assert.equal(calls,1)
 assert.notEqual(createHash('sha256').update(planStamp(p)).digest('hex'),p.simulatedReviewer.appointment)
})
test('provider still requires signed staff review even with the same designated account',async()=>{
 const {simulatedReviewer, ...base}=plan()
 const actor=simulatedReviewer.id
 const provider={...base,reviewer:actor,mode:'provider',rate:{model:'gpt-6.2-sol',priceId:'fixture',inputRate:1,outputRate:1,maxInput:10,maxOutput:5},
  hold:15,funding:{ticket:id(),exclusive:true,verifiedPrices:true,openingCalls:32,openingHeld:3544528000,approvedTotal:3544528025}}
 const env={ECV_REVIEW_MODE:'private-v1',ECV_REVIEW_ORGS:org,ECV_REVIEW_TRIAL:JSON.stringify(provider),
  ECV_TRIAL_PROVIDER:provider.funding.ticket,ECV_TRIAL_ENTERPRISE_KEY:'inert-offline-fixture',
  ECV_REVIEW_STATE:{getByName:()=>{throw Error('must not dispatch')}}}
 const status={op:'trialReview',org,action:'status'}
 const read=async q=>{
  assert.equal(q.op,'modules')
  return {stages:[9,10,11],duty:null}
 }
 assert.equal((await trialGateway(env,actor,status,read)).status,403)
 env.ECV_REVIEW_TRIAL=JSON.stringify({...provider,simulatedReviewer})
 assert.equal((await trialGateway(env,actor,status,read)).status,404)
})
test('lost confirmation is read back, does not cause another approval, and stale readback is rejected',async t=>{
 const p=plan(),{call}=store(t),judge=p.simulatedReviewer.id
 const pre=(await call(p,p.owner,'status')).body
 const state=(await call(p,p.owner,'submit',pre)).body
 let written
 const faulty=async cmd=>{
  if(cmd.action==='status'&&written)return state
  const out=(await call(p,judge,cmd.action,null,cmd)).body
  if(cmd.action==='grant')written=out.receipt
  return out
 }
 await assert.rejects(decide(faulty,p,'grant','grant@'+state.version+'@'+state.stamp),/CHECK_DECISION_READBACK/)
 const latest=(await call(p,judge,'status')).body
 assert.deepEqual(latest.receipt,written)
 assert.equal(latest.version,state.version+1)
 assert.equal((await call(p,judge,'grant',state)).status,409)
})
