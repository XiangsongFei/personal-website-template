import {test}from'node:test'
import assert from'node:assert/strict'
import {createHash}from'node:crypto'
import {compensation,projectDay}from'../scripts/host/legacy-proof.mjs'
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
function fixture(){
 const common={request:'a',revision:3,fingerprint:'v3'}
 const held={...common,batch:'trial',amount:104192000,state:'unknown'}
 const api={batch:'trial',sealed:true,count:1,attempts:[{request:'b',batch:'trial',ordinal:1,attempt:'dispatch-1'}]}
 const events={batch:'trial',sealed:true,exclusiveSender:true,rows:['reserved','pre_dispatch_rejected','terminal_no_retry']
  .map((state,i)=>({...common,sequence:i+10,state,dispatchOrdinal:null}))}
 const reconciliation={batch:'trial',operatorVerified:true,noPendingSender:true,apiDigest:hash(api),eventDigest:hash(events),holdDigest:hash(held),evidence:'synthetic',adjustments:[]}
 return {held,api,events,reconciliation,batch:'trial'}
}
test('a plausible fingerprint and no later attempt alone never release anything',()=>{
 const q=fixture()
 delete q.events
 assert.equal(compensation(q).state,'HOLD')
 assert.equal(compensation(q).approvedRelease,0)
})
test('terminal evidence conditional plan and reversal, no actual mutation',()=>{
 const q=fixture(),one=compensation(q)
 assert.equal(one.state,'NEEDS_INDEPENDENT_APPROVAL')
 assert.equal(one.candidate.delta+one.reversal.delta,0)
 q.approval={ticket:'test',independent:true,digest:one.digest}
 assert.equal(compensation(q).state,'REVIEWED_PROPOSAL_ONLY')
 q.reconciliation.adjustments=[{key:one.key}]
 assert.equal(compensation(q).state,'PRIOR_ADJUSTMENT')
})
test('contradiction, gap, interrupted chain or changed approved amount stops',()=>{
 for(const f of [q=>q.api.attempts[0].request='a',q=>q.events.rows[1].sequence++,q=>q.held.amount++,q=>q.reconciliation.noPendingSender=false]){
  const q=fixture();f(q);assert.equal(compensation(q).state,'HOLD')
 }
})
test('matching daily model usage cannot certify a single request invoice',()=>{
 const scope={day:'2026-06-05',project:'trial',zone:'UTC'}
 const local={...scope,exclusiveProject:true,sealed:true,entries:[{project:'trial',at:'2026-06-05T12:00:00Z',attempt:'api1',model:'mock',input:22,output:33,estimate:20,state:'completed'}]}
 const provider={...scope,final:true,verifiedExport:true,billed:21,currency:'USD',evidence:'export',models:[{model:'mock',calls:1,input:22,output:33}]}
 const out=projectDay({local,provider})
 assert.equal(out.state,'AGGREGATE_MATCH');assert.equal(out.approvedRelease,0)
 for(const x of [{day:'2026-06-06'},{verifiedExport:false},{models:[]},{project:'other'}])assert.equal(projectDay({local,provider:{...provider,...x}}).state,'HOLD')
 local.entries[0].state='unknown'
 assert.equal(projectDay({local,provider}).state,'HOLD')
})
