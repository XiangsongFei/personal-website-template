import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID as id} from 'node:crypto'
import {current,digest,enroll,journal,receipt,same,transition} from '../exhibit/ledger.mjs'
import {initialize,operate,visit} from '../exhibit/service.mjs'
import {sampleCompany} from './company/sample.mjs'
import {virtualPath} from '../lib/company/virtual.mjs'
const site={owner:id(),receipt:id(),publicationId:id(),approval:id(),version:9,epoch:2,
 origin:'https://sites.example-cv.com',expiresAt:Date.now()+3600000}
const req=lang=>new Request(site.origin+virtualPath+'?lang='+lang)
export function dbFixture(t){
 const db=new DatabaseSync(':memory:')
 t.after(()=>db.close())
 return {db,storage:{sql:{exec:(query,...bind)=>({toArray:()=>db.prepare(query).all(...bind)})},transactionSync(f){
  db.exec('BEGIN')
  try{const value=f();db.exec('COMMIT');return value}catch(error){db.exec('ROLLBACK');throw error}
 }}}
}
const namespace=x=>({getByName(){return x}})
function setup(t){
 const primary=dbFixture(t),witness=dbFixture(t),doc=sampleCompany()
 const a=journal(primary.storage),b=journal(witness.storage)
 const check={exhibitCurrent:key=>key===site.publicationId}
 const data={exhibitText:key=>key===site.publicationId?doc:null}
 const env={DISPLAY_LOG:namespace(a),DISPLAY_WITNESS:namespace(b),DISPLAY_MINIMUM:'1',
  ECV_COMPANY_STORE:namespace(data),ECV_COMPANY_ADDRESSES:namespace(check),ECV_REVIEW_STATE:namespace(check)}
 const text=digest(doc)
 const begin=()=>enroll(env,site,text)
 const run=async(action,r)=>operate(env,{action,expected:r.tip,confirmed:true,scope:r.scope,text})
 const serve=async()=>run('resume',await begin())
 return {primary,witness,a,b,doc,env,begin,run,serve,data}
}
test('empty, held and changed snapshots stay closed, only an exact fresh probe may resume',async t=>{
 const {env,begin,doc,run}=setup(t)
 assert.equal((await visit(req('en'),env)).status,404)
 const held=await begin()
 assert.equal((await visit(req('zh'),env)).status,404)
 const active=await run('resume',held)
 assert.equal((await visit(req('zh'),env)).status,200)
 await assert.rejects(run('hold',held),/STALE/)
 const lock=await run('hold',active)
 const name=doc.zh.name
 doc.zh.name='Old restored text'
 await assert.rejects(run('resume',lock),/MISMATCH/)
 assert.equal((await visit(req('en'),env)).status,404)
 doc.zh.name=name
 const resumed=await run('resume',lock)
 assert.equal(resumed.seq,4)
 await assert.rejects(run('resume',lock),/STALE/)
 await assert.rejects(begin(),/ALREADY_ENROLLED/)
})
test('absent, stale, unreadable or conflicting control copy cannot serve or recover',async t=>{
 const {env,serve,b}=setup(t)
 const r=await serve()
 for(const failed of [()=>null,()=>({...b.read(),seq:1}),()=>({...b.read(),text:'d'.repeat(64)}),()=>{throw Error('offline')}]){
  const fault={...env,DISPLAY_WITNESS:namespace({read:failed})}
  assert.equal((await visit(req('zh'),fault)).status,404)
  await assert.rejects(current(fault))
 }
 for(const floor of [null,'',undefined,String(r.seq+1)])assert.equal((await visit(req('zh'),{...env,DISPLAY_MINIMUM:floor})).status,404)
})
test('no side can reopen a stopped publication after a partial commit',async t=>{
 const {env,serve,b}=setup(t)
 const r=await serve()
 const original=b.append
 b.append=()=>Promise.reject(Error('failed witness'))
 await assert.rejects(transition(env,r.tip,'stop'),/INCOMPLETE_WRITE/)
 b.append=original
 assert.equal((await visit(req('en'),env)).status,404)
 await assert.rejects(current(env),/DIVERGED/)
})
test('concurrent withdrawal wins over an in-flight response; no stale reactivation',async t=>{
 const {env,serve,data,doc,run,primary,witness}=setup(t)
 const active=await serve(),was=await current(env)
 data.exhibitText=async()=>{await run('stop',active);return doc}
 assert.equal((await visit(req('en'),env)).status,404)
 await assert.rejects(same(env,was),/STOPPED/)
 const restarted={...env,DISPLAY_LOG:namespace(journal(primary.storage)),DISPLAY_WITNESS:namespace(journal(witness.storage))}
 const stopped=receipt(await current(restarted))
 assert.deepEqual(await run('stop',stopped),stopped)
 assert.equal((await visit(req('zh'),restarted)).status,404)
 await assert.rejects(run('resume',stopped),/CHECK_REQUIRED/)
 await assert.rejects(initialize(env,site,{confirmed:true,scope:stopped.scope,text:digest(doc)}))
})

test('interruption, recovery and rollback must all remain held until fresh comparison',async t=>{
 const {preview,restoreOrRollback,resume,stop}=await import('../exhibit/restore.mjs')
 const {env,serve,doc}=setup(t)
 const rpc={run:c=>operate(env,c)}
 const old=await serve()
 await assert.rejects(restoreOrRollback(rpc,old,async()=>{
  assert.equal((await visit(req('zh'),env)).status,404)
  throw Error('interrupted')
 }),/interrupted/)
 const current=await preview(rpc)
 assert.equal(current.state,'held')
 let executions=0
 const replace=async lock=>{executions++;return {...lock,checked:true}}
 await assert.rejects(restoreOrRollback(rpc,old,replace),/RECHECK/)
 assert.equal(executions,0)
 const locked=await restoreOrRollback(rpc,current,replace)
 assert.equal(executions,1)
 await assert.rejects(resume(rpc,locked,{...current,text:digest(doc),confirmed:true}),/APPROVAL/)
 const live=await resume(rpc,locked,{...locked,text:digest(doc),confirmed:true})
 await stop(rpc,live)
 await assert.rejects(restoreOrRollback(rpc,await preview(rpc),replace))
 assert.equal(executions,1)
})
test('a previously missing business snapshot cannot silently become visible after restoration',async t=>{
 const {env,serve,data,doc}=setup(t)
 await serve()
 data.exhibitText=()=>null
 assert.equal((await visit(req('en'),env)).status,404)
 data.exhibitText=()=>doc
 assert.equal((await current(env)).state,'held')
 assert.equal((await visit(req('en'),env)).status,404)
})
test('a recovery interleaved with a terminal stop cannot resurrect v9',async t=>{
 const {terminalStop}=await import('../exhibit/ledger.mjs')
 const {env,begin,run}=setup(t)
 const lock=await begin()
 const outcomes=await Promise.allSettled([run('resume',lock),terminalStop(env,site.owner)])
 assert.equal(outcomes[1].status,'fulfilled')
 assert.equal(outcomes[1].value.state,'stopped')
 assert.equal((await current(env)).state,'stopped')
 assert.equal((await visit(req('zh'),env)).status,404)
})
