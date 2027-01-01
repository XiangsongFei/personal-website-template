import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync}from'node:fs'
import {tmpdir}from'node:os'
import {join}from'node:path'
import {randomUUID as id}from'node:crypto'
import {trialOrg as org,jobs}from'../../lib/recruitment-review/trial.mjs'
import {decide}from'../../scripts/trial/native.mjs'
import {reviewerSQL}from'../../scripts/trial/eligibility.mjs'
import {contactRelease}from'../../scripts/contact/release.mjs'
import {memberAccess}from'../../scripts/recruitment/member-access.mjs'
import {fixture}from'./fixture.mjs'
import {setup}from'./worker.mjs'

const patch=(v,op)=>"SET ecv.sim_reviewer='simulation-review-v1-"+op+"';\n"+reviewerSQL(v,op)
test('PG17: exact upgrade and rollback on each shipped router, no official decisions',async t=>{
 const f=await fixture(t)
 const state=()=>f.sql(`SELECT json_build_array(oid,proowner,prosrc,proacl,proconfig,
  pg_has_role(current_user,proowner,'SET'),has_schema_privilege(proowner,'cv_recruit','CREATE'))::text
  FROM pg_proc WHERE oid='cv_recruit.run(jsonb)'::regprocedure`)
 const initial=await state()
 await assert.rejects(f.sql(reviewerSQL('original','up')),{code:'42501'})
 await assert.rejects(f.sql(patch('members','up')),{code:'42501'})
 assert.equal(await state(),initial)
 for(const variant of ['original','members']){
  if(variant==='members')await f.sql("SET ecv.member_access='isolated-apply';\n"+memberAccess('apply'))
  for(const contact of [false,true]){
   const route=contact?variant+'-contact':variant
   const change=dir=>f.sql("BEGIN;SET LOCAL ecv.contact_release='confirmed-email-v1-"+dir+"';\n"+contactRelease(dir,variant)+'COMMIT;')
   if(contact)await change('up')
   const baseline=await state()
   assert.equal(await f.sql(reviewerSQL(route)),'before')
   await assert.rejects(f.sql(patch(route,'up').replace('COMMIT;','SELECT 1/0; COMMIT;')),{code:'22012'})
   assert.equal(await state(),baseline)
   await f.sql(patch(route,'up'))
   assert.equal(await f.sql(reviewerSQL(route)),'installed')
   await assert.rejects(f.sql(patch(route,'up')),{code:'42501'})
   await f.sql(patch(route,'down'))
   assert.equal(await state(),baseline)
   if(contact)await change('down')
   console.log('restored original function, role and ACL',route)
  }
  if(variant==='members')await f.sql("SET ecv.member_access='isolated-revert';\n"+memberAccess('revert'))
 }
 assert.equal(await state(),initial)
})
test('signed Users: no staff or enterprise access, no talent, manual grant and durable reviewer withdrawal',
 {timeout:160000},async t=>{
 const f=await fixture(t)
 await f.open()
 const owner=await f.account('owner'),judge=await f.account('judge'),outsider=await f.account('outsider')
 const plan={org,owner:owner.id,mode:'simulated',until:Date.now()+3600000,cap:120,requests:12,hold:10,
  simulatedReviewer:{id:judge.id,appointment:id(),expiresAt:Date.now()+600000}}
 const dir=mkdtempSync(join(tmpdir(),'ecv-review-only-'))
 const boot=()=>setup(t,undefined,undefined,undefined,false,undefined,undefined,{fixture:f,dir,plan})
 const app=await boot()
 const a=await app.session('owner',false),b=await app.session('judge',false),c=await app.session('outsider',false)
 const api=me=>async(cmd,status=200)=>{
  const r=await me.visit('/api/recruitment',cmd)
  assert.equal(r.status,status,cmd.op+' '+cmd.action)
  assert.match(r.headers.get('cache-control'),/no-store/)
  return r.json()
 }
 const current=me=>decide(api(me),plan,'status')
 const doAction=(me,action,state)=>decide(api(me),plan,action,action+'@'+state.version+'@'+state.stamp)
 const q={op:'trialReview',org,action:'status'}
 await api(b)(q,400)
 await f.sql(patch('original','up'))
 const before=await current(b)
 assert.equal(before.role,'simulation_review')
 assert.equal(before.certified,false)
 assert.equal(before.state,'unreviewed')
 assert.equal((await b.visit('/dashboard/management')).status,403)
 assert.equal((await b.visit('/dashboard/enterprise')).status,403)
 await api(c)(q,403)
 for(const op of ['approve','reject','reviewQueue','organizations','jobs','browse','inspect','match','propose','receipt','reviewMaterial','modules','simReviewerScope']){
  await api(b)({op},403)
 }
 const review=await doAction(a,'submit',await current(a))
 const grant={...q,action:'grant',stamp:review.stamp,expected:review.version,confirmed:true}
 await api(a)(grant,403)
 await api(c)(grant,403)
 await api(b)({...grant,org:id()},403)
 const declined=await doAction(b,'decline',await current(b))
 assert.equal(declined.state,'declined')
 await api(b)(grant,409)
 await doAction(a,'submit',await current(a))
 const receipt=await doAction(b,'grant',await current(b))
 assert.equal(receipt.state,'test_only')
 assert.equal(receipt.certified,false)
 assert.equal(receipt.usage,undefined)
 assert.equal((await current(b)).receipt.id,receipt.receipt.id)
 const material={op:'reviewMaterial',org,job:jobs[0].id,version:1,task:'JD_GENERATE',action:'load',request:id(),expected:0,language:'zh'}
 await api(b)(material,403)
 await api(a)(material)
 assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.staff'),'0')
 assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.orgs'),'0')
 assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.receipts'),'0')
 assert.equal((await doAction(b,'stop',receipt)).state,'stopped')
 await api(a)(material,403)
 for(const role of ['operations','review']){
  await f.sql(`INSERT INTO cv_recruit.staff VALUES('${judge.id}','${role}',now()+interval '1 hour')`)
  await api(b)(q,403)
  await api(b)({op:'reviewQueue'},403)
  await f.sql(`UPDATE cv_recruit.staff SET expires=now()-interval '1 minute' WHERE account='${judge.id}'`)
  await api(b)(q,403)
  await f.sql(`DELETE FROM cv_recruit.staff WHERE account='${judge.id}'`)
 }
 await doAction(a,'submit',await current(a))
 await doAction(b,'grant',await current(b))
 const other=await f.change('outsider','createOrg',{name:'Empty unverified synthetic company'})
 await f.sql(`INSERT INTO cv_recruit.members(org,account,access)VALUES('${other.org}','${judge.id}','viewer')`)
 // A draft organization's member is not included in the ordinary directory.
 assert.deepEqual(await f.post('judge',{op:'organizations',page:0}),[])
 await api(b)(q,403)
 await api(a)(material,403)
 const cancelled=await doAction(a,'revokeReviewer',await current(a))
 assert.equal(cancelled.state,'revoked')
 await f.sql(`DELETE FROM cv_recruit.members WHERE account='${judge.id}'`)
 await app.mf.dispose()
 const next=await boot()
 const signed=await next.session('judge',false)
 await api(signed)(q,403)
 const again=await next.session('owner',false)
 assert.deepEqual((await current(again)).receipt,cancelled.receipt)
 await api(again)(material,403)
 assert.equal(await f.sql(`SELECT count(*) FROM cv_recruit.orgs WHERE owner_id='${outsider.id}' AND state='draft'`),'1')
 await f.sql(patch('original','down'))
 await api(signed)(q,400)
})

test('only a confirmed designated test identity with no ownership qualifies', {timeout:90000},async t=>{
 const f=await fixture(t)
 await f.open()
 const owner=await f.account('applicant'),judge=await f.account('check-only')
 await f.sql(patch('original','up'))
 const scope=()=>f.post('applicant',{op:'simReviewerScope',reviewer:judge.id})
 assert.deepEqual(await scope(),{actorClear:true,reviewerClear:true})
 await f.sql(`UPDATE auth.users SET email_confirmed_at=NULL WHERE id='${judge.id}'`,true)
 assert.deepEqual(await scope(),{actorClear:true,reviewerClear:false})
 await f.sql(`UPDATE auth.users SET email_confirmed_at=now() WHERE id='${judge.id}'`,true)
 assert.deepEqual(await scope(),{actorClear:true,reviewerClear:true})
 await f.change('check-only','createOrg',{name:'Unverified synthetic draft'})
 assert.deepEqual(await scope(),{actorClear:true,reviewerClear:false})
 await f.change('applicant','createOrg',{name:'Other synthetic draft'})
 assert.deepEqual(await scope(),{actorClear:false,reviewerClear:false})
 assert.notEqual(owner.id,judge.id)
})
