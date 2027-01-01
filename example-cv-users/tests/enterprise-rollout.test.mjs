import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {enterprisePreview} from '../lib/account/enterprise-preview.ts'
const id=randomUUID(), other=randomUUID(), now=Date.now()
const pin={owner:id,until:now+10000,mode:'synthetic-owner-v1'}
const env=(v=pin)=>({ECV_ENTERPRISE_PREVIEW:JSON.stringify(v)})
const user={id,passwordPurpose:true}
test('no account changes by default or on malformed or expired appointments',()=>{
 for(const value of [{},{ECV_ENTERPRISE_PREVIEW:'broken'},env(null),env([pin]),env({...pin,mode:'provider'}),env({...pin,until:now}),env({...pin,owner:'any'}),env({...pin,hr:other})]){
  assert.equal(enterprisePreview(value,user,now),false)
 }
})
test('one server-selected password identity, no inherited trial or provider eligibility',()=>{
 assert.equal(enterprisePreview(env(),user,now),true)
 assert.equal(enterprisePreview(env(),user,now+10000),false)
 assert.equal(enterprisePreview(env(),{id:other,passwordPurpose:true},now),false)
 assert.equal(enterprisePreview(env(),{id,passwordPurpose:false},now),false)
 assert.equal(enterprisePreview({...env(),ECV_REVIEW_TRIAL:'{}'},user,now),false)
 assert.equal(enterprisePreview({...env(),ECV_REVIEW_MODE:'private-v1'},user,now),false)
})
