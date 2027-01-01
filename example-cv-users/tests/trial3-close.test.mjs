import assert from 'node:assert/strict'
import {test}from'node:test'
import {mkdtempSync,writeFileSync,readFileSync,realpathSync} from 'node:fs'
import {tmpdir}from'node:os'
import {join}from'node:path'
import {plan,closing}from'../scripts/host/trial3-close.mjs'
const sample=()=>{
 const api=Array.from({length:32},(_,i)=>({batch:'third',org:'fictional',model:'sample',task:'draft',
  attempt:'a-'+i,request:i<2?'retry':'trial-'+i,fingerprint:'f-'+i,providerRef:'p-'+i,hold:100000000,
  state:i?'observed':'unusable',estimate:800}))
 delete api[2].providerRef;api[2].state='unknown'
 const workspace=[{...api[1],hold:120000000},{...api[2],hold:224528000}]
 return {sealed:true,batch:'third',calls:32,held:3544528000,apiHeld:3200000000,workspaceHeld:344528000,
  api,workspace,receipts:[]}
}
const bill=x=>({...x,receipt:'i-'+x.attempt,billed:12000,currency:'USD',final:true,
 granularity:'request',evidence:'final-line-'+x.attempt})
test('no usable money follows from the known aggregate or a possible duplicate',()=>{
 const summary=plan({batch:'third',calls:32,held:3544528000})
 assert.equal(summary.excess,544528000);assert.equal(summary.release,0)
 assert.equal(summary.actualBill,null);assert.equal(summary.mayDispatch,false)
 const p=plan(sample())
 assert.equal(p.before,p.projected)
 assert.equal(p.distinctRequests,31)
 assert.equal(p.duplicateCandidates.length,1)
 assert.equal(p.estimateKnown,25600)
 assert.equal(p.billedConfirmed,0)
})
test('retry attempts remain distinct, invoices may include a rejected suggestion',()=>{
 const x=sample()
 x.receipts=x.api.slice(0,2).map(bill)
 const p=plan(x)
 assert.equal(p.proposals.length,2)
 assert.equal(p.projected,3544528000-320000000+24000)
 assert.equal(p.before,3544528000)
 assert.equal(p.mayDispatch,false)
 assert.throws(()=>plan({...x,receipts:[...x.receipts,x.receipts[0]]}),/DUPLICATE/)
})
test('missed reply requires a positive independent linkage; no estimate, aggregate or wrong tenant',()=>{
 const x=sample()
 const c={...bill(x.api[2]),providerRef:'late'}
 for(const change of [{},{late:true},{granularity:'day'},{final:false},{org:'another'},{billed:200000000}]){
  assert.throws(()=>plan({...x,receipts:[{...c,...change}]}))
 }
 x.receipts=[{...c,late:true,dispatchEvidence:'dedicated-request-record'}]
 const p=plan(x)
 assert.equal(p.proposals[0].overlap,0)
 assert.equal(p.proposals[0].release,100000000-c.billed)
 assert.throws(()=>plan({...x,receipts:[{...x.receipts[0],providerRef:'p-0'}]}),/REUSED/)
})
test('independent close register: explicit operator, concurrent replays, correction and immutable books',()=>{
 const x=sample()
 x.receipts=[bill(x.api[1])]
 const path=join(mkdtempSync(join(tmpdir(),'closed-fixture-')),'adjustments.db')
 writeFileSync(path,'')
 const file=realpathSync(path)
 const pre=closing(x,file)
 assert.equal(readFileSync(file).length,0)
 const ticket={ticket:'one',file,action:'apply',planId:pre.planId,offline:true,dispatchPaused:true,approved:true}
 assert.throws(()=>closing(x,file,'apply',{...ticket,approved:false}),/APPROVAL/)
 const original=JSON.stringify(x)
 const after=closing(x,file,'apply',ticket)
 assert.equal(JSON.stringify(x),original)
 assert.equal(after.billedConfirmed,12000)
 assert.equal(after.before,pre.projected)
 assert.equal(closing(x,file).proposals.length,0)
 assert.throws(()=>closing(x,file,'apply',ticket),/STALE/)
 assert.throws(()=>closing({...x,workspace:[...x.workspace].reverse()},file),/BOOK_CHANGED/)
 const undo={...ticket,action:'reverse',ticket:'two',undo:'one',planId:after.planId}
 assert.equal(closing({...x,receipts:[]},file,'reverse',undo).before,3544528000)
 assert.throws(()=>closing({...x,receipts:[]},file,'reverse',undo),/STALE/)
})
