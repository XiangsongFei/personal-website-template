import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {usageBook} from '../lib/recruitment-review/usage.node.mjs'
import {privateEditor} from '../lib/recruitment-review/workspace.node.mjs'
function fixture(t){
 const file=join(mkdtempSync(join(tmpdir(),'aggregate-')),'local.sqlite')
 const open=(org,carry)=>{
  const meter=usageBook(file,{membership:()=>({org,actor:'hr1',role:'owner',active:true,verified:true,canDraft:true}),
   receipt:async()=>null,shared:carry})
  t.after(()=>meter.close())
  meter.open('trial',20,100000000)
  return request=>meter.reserve({batch:'trial',request,task:'JD_GENERATE',version:'r1',content:'synthetic',hold:5000000})
 }
 return {open,file}
}
test('two companies share last request and retry survives reopen',t=>{
 const {open}=fixture(t),cap={calls:99,occupied:0}
 const a=open('org-a',cap),b=open('org-b',cap)
 assert.equal(a('one').dispatch,true)
 assert.throws(()=>b('two'),/LIMIT/)
 assert.equal(open('org-a',cap)('one').dispatch,false)
 assert.throws(()=>open('org-b',{calls:0,occupied:0})('three'),/BATCH_CONFLICT/)
 assert.throws(()=>open('org-b')('four'),/BATCH_CONFLICT/)
})
test('outstanding amount consumes exact remaining money across organizations',t=>{
 const {open}=fixture(t),cap={calls:0,occupied:2995000000}
 const a=open('org-a',cap),b=open('org-b',cap)
 assert.equal(a('one').dispatch,true)
 assert.throws(()=>b('two'),/LIMIT/)
})
test('missing baseline prevents starting any provider adapter',t=>{
 const {file}=fixture(t)
 assert.throws(()=>privateEditor({file,batch:'trial',adapter:{kind:'provider',generate:assert.fail,receipt:assert.fail},
  allocations:[{org:'org',owner:'hr1',hold:10,cap:20,requests:1}]}),/BUDGET/)
})
