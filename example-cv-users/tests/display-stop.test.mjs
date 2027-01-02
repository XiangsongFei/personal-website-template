import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID as id} from 'node:crypto'
import {edgeOnly,recordStop} from '../lib/company/display-stop.mjs'
import {virtualPath} from '../lib/company/virtual.mjs'
import {trialOrg} from '../lib/recruitment-review/trial.mjs'
test('only the independent gate owns both old and new public addresses',async()=>{
 for(const host of ['sites.example-cv.com','example-cv.com']){
  const base='https://'+host
  for(const path of [virtualPath,virtualPath+'?lang=en',virtualPath+'/media/1/2.png'])assert.ok(edgeOnly(new URL(base+path)))
  for(const path of ['/','/company/other','/company/virtual/fictional-studio-two','/personal'])assert.equal(edgeOnly(new URL(base+path)),false)
 }
 const owner=id()
 const capability={stop:(o,a)=>{
  assert.equal(o,trialOrg);assert.equal(a,owner)
  return {version:9,state:'stopped',seq:12}
 }}
 assert.equal(await recordStop({},owner),false)
 assert.equal(await recordStop({ECV_EXHIBIT_STOP:capability},owner),true)
 assert.equal(await recordStop({ECV_EXHIBIT_STOP:{stop:()=>({version:8,state:'live'})}},owner),false)
})
test('a read-only offline plan never releases a hold',async()=>{
 const {plan}=await import('../exhibit/plan.mjs')
 const r={scope:'b'.repeat(64),version:9,tip:'1'.repeat(64),seq:5,state:'held',until:Date.now()+10000}
 const expected={minimum:5,scope:r.scope}
 for(const b of [null,{...r,seq:4},{...r,tip:'0'.repeat(64)},{...r,state:'stopped'}])assert.equal(plan(r,b,expected).decision,'HOLD')
 assert.equal(plan(r,r,expected).allowRestore,false)
 assert.equal(plan(r,r,{...expected,minimum:6}).decision,'HOLD')
})

test('an independent reviewer stop is recorded before the business mutation',async()=>{
 const {trialGateway}=await import('../lib/recruitment-review/trial-gateway.mjs')
 const reviewer=id(),owner=id(),events=[]
 const trial={org:trialOrg,owner,mode:'simulated',until:Date.now()+70000,requests:2,cap:10,hold:2,
  simulatedReviewer:{id:reviewer,appointment:id(),expiresAt:Date.now()+60000}}
 const env={ECV_REVIEW_MODE:'private-v1',ECV_REVIEW_ORGS:trialOrg,ECV_REVIEW_TRIAL:JSON.stringify(trial),
  ECV_COMPANY_ORIGIN:'https://sites.example-cv.com',
  ECV_REVIEW_STATE:{getByName(){return {run(actor,stamp,c){
   events.push(c.action)
   return {status:200,body:{version:2,stamp:'trial',receipt:{action:'grant'}}}
  }}}}}
 const read=c=>c.op==='modules'?{stages:[9,11],duty:null}:{actorClear:true,reviewerClear:true}
 const cmd={op:'trialReview',org:trialOrg,action:'stop',confirmed:true,stamp:'trial',expected:2}
 assert.equal((await trialGateway(env,reviewer,cmd,read)).status,503)
 assert.deepEqual(events,['status'])
 env.ECV_EXHIBIT_STOP={stop(org,actor){
  assert.equal(actor,owner)
  events.push('persist')
  return {version:9,state:'stopped',seq:4}
 }}
 assert.equal((await trialGateway(env,owner,cmd,read)).status,403)
 assert.equal((await trialGateway(env,reviewer,cmd,read)).status,200)
 assert.deepEqual(events,['status','status','persist','stop'])
})
