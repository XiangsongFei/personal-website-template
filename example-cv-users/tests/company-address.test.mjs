import {test}from'node:test'
import assert from'node:assert/strict'
import {randomUUID as id}from'node:crypto'
import {DatabaseSync}from'node:sqlite'
import {addressStore,currentGate,nativeDirectory}from'../lib/company/address.mjs'
import {releasePeriod}from'../lib/publication/address-lifecycle.ts'
const now=1800000000000
function setup(t){
 const db=new DatabaseSync(':memory:')
 t.after(()=>db.close())
 const storage={sql:{exec:(s,...a)=>({toArray:()=>db.prepare(s).all(...a)})},
  transactionSync(fn){
   db.exec('BEGIN')
   try{const r=fn();db.exec('COMMIT');return r}
   catch(e){db.exec('ROLLBACK');throw e}
  }}
 let time=now,run=addressStore(storage,()=>time)
 const gate={org:id(),slug:'lily-lab',epoch:9,confirmed:true,active:true,validUntil:now+7000,issuedAt:now}
 return {gate,act:(cmd,g=gate)=>run(g,cmd),move:n=>{time=n;gate.validUntil=n+1000;gate.issuedAt=n},restart:()=>{run=addressStore(storage,()=>time)}}
}
test('no ambient eligibility, ambiguous registrations remain private',t=>{
 const {gate:g}=setup(t)
 const env={ECV_COMPANY_ADDRESS_MODE:'controlled-v1',ECV_COMPANY_ADDRESSES:{getByName(){throw Error('unused')}}}
 assert.ok(!nativeDirectory({}))
 const query=rows=>currentGate({...env,ECV_COMPANY_APPROVALS:JSON.stringify(rows)},g.org,g.slug,g.epoch,now)
 assert.deepEqual(query([g]),g)
 for(const x of [{active:false},{epoch:8},{confirmed:false},{validUntil:now},{issuedAt:now+1},{validUntil:now+86400001}])assert.equal(query([{...g,...x}]),undefined)
 assert.equal(query([g,g]),undefined)
})
test('independent address watermark, retry, expiry, old publication and lease mismatch',t=>{
 const {gate,act,restart,move}=setup(t)
 const pub={action:'publish',publicationId:id(),version:1,request:id()}
 assert.equal(act().active,false)
 assert.equal(act(pub).active,true)
 assert.deepEqual(act(pub),act())
 assert.equal(act({...pub,action:'restrict',request:id(),version:3}).floor,3)
 assert.throws(()=>act({...pub,version:2,request:id()}))
 assert.throws(()=>act(undefined,{...gate,org:id()}))
 const release={action:'release',version:4,request:id()}
 assert.equal(act(release).days,30)
 restart();assert.equal(act(release).publicationId,null)
 move(now+releasePeriod-1);assert.equal(act().days,1)
 move(now+releasePeriod);assert.equal(act().days,0)
 assert.throws(()=>act({action:'cancel',version:5,request:id()}))
 assert.equal(act().active,false)
})
test('cancel preserves name and never restores a publish pointer',t=>{
 const {act}=setup(t)
 act({action:'publish',publicationId:id(),version:1,request:id()})
 act({action:'release',request:id(),version:2})
 const cancel={action:'cancel',request:id(),version:3}
 const v=act(cancel)
 assert.equal(v.state,'held');assert.equal(v.active,false)
 assert.equal(v.publicationId,null)
 assert.deepEqual(act(cancel),v)
})
