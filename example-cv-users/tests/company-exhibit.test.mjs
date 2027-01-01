import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID as id} from 'node:crypto'
import {anniversary,exhibition,storageExhibition,confirmed,published,textOnly,exhibitionRead} from '../lib/company/exhibit.mjs'
import {virtualPlan,virtualSlug} from '../lib/company/virtual.mjs'
import {trialOrg as org} from '../lib/recruitment-review/trial.mjs'
const until=Date.parse('2027-01-02T10:55:48+08:00')
const expiresAt=Date.parse('2037-01-02T10:55:48+08:00')
function lab(){
 const owner=id(),approval=id(),receipt=id(),publicationId=id()
 const p={owner,org,mode:'simulated',requests:3,hold:10,cap:30,until,
  simulatedReviewer:{id:id(),appointment:id(),expiresAt:until}}
 const lease={org,owner,mode:'virtual-site-v1',confirmed:true,approval,receipt,epoch:2,slug:virtualSlug,issuedAt:until-40000,validUntil:until}
 const display={mode:'fictional-text-v1',confirmed:true,origin:'https://sites.example-cv.com',approval,receipt,epoch:2,
  publicationId,version:9,issuedAt:until-20000,expiresAt}
 const env={ECV_COMPANY_ORIGIN:display.origin,ECV_VIRTUAL_PUBLISHER:JSON.stringify(lease),ECV_VIRTUAL_EXHIBIT:JSON.stringify(display),
    ECV_REVIEW_TRIAL:JSON.stringify(p),ECV_REVIEW_MODE:'private-v1',ECV_REVIEW_ORGS:org}
 return {p,lease,env,display}
}
test('only the existing text decision survives the editor, preview and reviewer window',()=>{
 const {env,display}=lab()
 assert.equal(anniversary(until),expiresAt)
 assert.equal(virtualPlan(env),undefined)
 for(const now of [until,until+1,expiresAt-1])assert.equal(exhibition(env,now).publicationId,display.publicationId)
 for(const now of [display.issuedAt-1,expiresAt,expiresAt+1])assert.equal(exhibition(env,now),null)
 for(const alter of [{expiresAt:expiresAt+1},{version:10},{confirmed:false},{issuedAt:until},{epoch:1},{receipt:id()},{other:true}]){
  assert.equal(exhibition({...env,ECV_VIRTUAL_EXHIBIT:JSON.stringify({...display,...alter})},until),null)
 }
 assert.equal(exhibition({...env,ECV_TRIAL_PROVIDER:id()},until),null)
})
test('exact approval, public pointer and immutable snapshot are independent of private drafts',()=>{
 const {env,display}=lab(),pin=exhibition(env,until+1)
 const sql=row=>({sql:{exec:()=>({toArray:()=>[row]})}})
 const data=body=>sql({body:JSON.stringify(body)})
 const authority={stamp:pin.stamp,actor:pin.reviewer,receipt:pin.receipt,appointment:pin.appointment,action:'grant',state:'test_only',at:until-30000}
 assert.ok(confirmed(sql(authority),pin))
 for(const a of [{state:'stopped'},{actor:id()},{stamp:id()},{action:'revokeReviewer'}])assert.equal(confirmed(sql({...authority,...a}),pin),false)
 const record={org,slug:virtualSlug,epoch:pin.epoch,state:'published',publicationId:display.publicationId}
 const row={record,last:9,lease:pin.epoch}
 assert.ok(published(data(row),pin))
 for(const a of [{last:10},{lease:3},{record:{...record,state:'withdrawn'}}])assert.equal(published(data({...row,...a}),pin),false)
 const live={draft:{name:'visible'},receipt:{at:until-25000,id:pin.publicationId,version:9,team:false,contact:false},slug:pin.slug,expires:until,grants:{}}
 const state={live,epoch:pin.epoch,draft:{name:'unsaved'}}
 assert.deepEqual(textOnly(data(state),pin),live.draft)
 assert.equal(textOnly(data({...state,live:null}),pin),null)
 assert.equal(textOnly(data({...state,live:{...live,grants:{logo:{}}}}),pin),null)
})
test('a concurrent withdrawal during a read suppresses the result',async()=>{
 const {env}=lab(),pin=exhibition(env,until+1)
 let active=true
 const gate={getByName:()=>({exhibitCurrent:()=>active})}
 const store={getByName:()=>({exhibitText(){active=false;return {name:'visible'}}})}
 assert.equal(await exhibitionRead({...env,ECV_REVIEW_STATE:gate,ECV_COMPANY_ADDRESSES:gate,ECV_COMPANY_STORE:store},pin),null)
})

test('staged object readers can only serve a pinned caller and never override a stop',()=>{
 const {env,display}=lab()
 const stage={...env,ECV_VIRTUAL_STORAGE_STAGE:env.ECV_VIRTUAL_EXHIBIT}
 delete stage.ECV_VIRTUAL_EXHIBIT
 assert.equal(exhibition(stage,until),null)
 assert.deepEqual(storageExhibition(stage,until),exhibition(env,until))
 assert.equal(storageExhibition(stage,expiresAt),null)
 assert.equal(storageExhibition({...stage,ECV_VIRTUAL_EXHIBIT:'off'},until),null)
 assert.equal(storageExhibition({...stage,ECV_VIRTUAL_EXHIBIT:''},until),null)
 assert.equal(storageExhibition({...stage,ECV_TRIAL_PROVIDER:'enabled'},until),null)
 assert.equal(storageExhibition({...stage,ECV_VIRTUAL_STORAGE_STAGE:JSON.stringify({...display,version:10})},until),null)
})
