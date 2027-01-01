import {test}from'node:test'
import {join}from'node:path'
import {tmpdir}from'node:os'
import {mkdtempSync}from'node:fs'
import {DatabaseSync} from 'node:sqlite'
import assert from'node:assert/strict'
import {usageBook}from'../lib/recruitment-review/usage.node.mjs'
import {responsesAdapter}from'../scripts/host/responses.mjs'
import {compare,reconcileFile}from'../scripts/host/settle.mjs'
const batch='demo',org='demo',actor='member'
const both={batch,org,attempt:'a',request:'r',providerRef:'response-1',model:'model',task:'JD_GENERATE',fingerprint:'h',hold:200,state:'observed'}
const trial={batch,api:[both],workspace:[{...both,hold:100}],apiHeld:200,workspaceHeld:100,calls:1}
test('aggregate evidence releases nothing',()=>{
 const r=compare({batch,calls:25,apiHeld:2814184000,workspaceHeld:104192000})
 assert.equal(r.status,'DETAIL_REQUIRED');assert.equal(r.available,81624000);assert.equal(r.approvedRelease,0)
})
test('same provider, request, fingerprint, attempt and tenant only',()=>{
 const r=compare(trial);assert.equal(r.possibleOverlap,100);assert.equal(r.occupied,300)
 assert.equal(compare({...trial,workspace:[{...trial.workspace[0],state:'unknown'}]}).possibleOverlap,0)
 assert.throws(()=>compare({...trial,workspace:[{...trial.workspace[0],org:'other'}]}),/CONFLICT/)
 assert.throws(()=>compare({...trial,calls:2}),/INCOMPLETE/)
 const again={...both,attempt:'b',providerRef:'response-2'}
 assert.equal(compare({...trial,calls:2,apiHeld:400,api:[both,again]}).afterReview,400)
})
function setup(t){
 const file=join(mkdtempSync(join(tmpdir(),'review-')),'fake.sqlite')
 const m=usageBook(file,{membership:()=>({org,actor,active:true,verified:true,canDraft:true,role:'owner'}),
  receipt:()=>null,shared:{calls:25,occupied:2918376000}})
 const adapter=responsesAdapter({file,apiKey:'offline',rate:{model:'gpt-6.2-sol',inputRate:1,outputRate:1,maxInput:5000,maxOutput:100,priceId:'sample'},transport:assert.fail})
 adapter.close()
 m.open(batch,10,10000)
 const db=new DatabaseSync(file)
 t.after(()=>{m.close();db.close()})
 const add=(request,observed=true)=>{
  const ticket=m.reserve({batch,request,version:'v1',hold:200,content:'job',task:'JD_GENERATE'})
  if(!observed){m.unknown(batch,request);return}
  db.prepare('INSERT INTO provider_observation(org,batch,actor,request,task,fingerprint,attempt,model,price_id,state,provider_ref,estimate) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
   .run(org,batch,actor,request,'JD_GENERATE',ticket.fingerprint,'id-'+request,'model','demo','observed','provider-'+request,90)
  return {org,request,receipt:'invoice-'+request,attempt:'id-'+request,providerRef:'provider-'+request,
   model:'model',fingerprint:ticket.fingerprint,billed:110,currency:'USD',final:true,granularity:'request',evidence:'checked'}
 }
 const receipt=add('one'),plan={batch,receipts:[receipt]},assess=()=>reconcileFile(file,plan)
 const approval={ticket:'approval-1',offline:true,operatorApproved:true,planId:assess().planId}
 return {file,add,db,receipt,plan,approval,assess,m}
}
test('one bill settles exactly once, rollback restores reserve and preserves history',t=>{
 const {file,plan,approval,db,assess}=setup(t)
 const p=assess();assert.equal(p.delta,-90)
 assert.throws(()=>reconcileFile(file,plan,'apply'),/NO_APPROVAL/)
 assert.equal(reconcileFile(file,plan,'apply',approval).settledKnown,110)
 assert.equal(assess().changes.length,0)
 assert.throws(()=>reconcileFile(file,plan,'apply',approval),/STALE/)
 assert.equal(reconcileFile(file,plan,'rollback',{...approval,ticket:'cancel',restoreTicket:approval.ticket}).occupied,p.before.occupied)
 assert.equal(db.prepare('SELECT COUNT(*) n FROM settlement_audit').get().n,2)
})
test('stale balances, aggregate bills, overages and unmatched attempts never free funds',t=>{
 const {file,plan,receipt,approval,add}=setup(t)
 add('lost',false)
 assert.throws(()=>reconcileFile(file,plan,'apply',approval),/STALE/)
 for(const diff of [{request:'lost'},{billed:201},{granularity:'daily'},{final:false},{fingerprint:'other'},{providerRef:'absent'}])
  assert.throws(()=>reconcileFile(file,{batch,receipts:[{...receipt,...diff}]}))
 assert.equal(reconcileFile(file,{batch,receipts:[]}).unknown,1)
})
test('rollback cannot spend a reservation already reused by the same company',t=>{
 const {file,plan,approval,db,m}=setup(t)
 db.prepare('UPDATE enterprise_budget SET cap=300 WHERE org=? AND batch=?').run(org,batch)
 reconcileFile(file,plan,'apply',approval)
 m.reserve({batch,request:'another',version:'v1',hold:150,content:'position',task:'JD_GENERATE'})
 assert.throws(()=>reconcileFile(file,plan,'rollback',{...approval,ticket:'deny',restoreTicket:approval.ticket}),/ORG_BUDGET/)
 assert.equal(db.prepare('SELECT sum(coalesce(billed,hold)) AS use FROM enterprise_usage').get().use,260)
 assert.equal(db.prepare('SELECT count(*) AS n FROM settlement_audit').get().n,1)
})
