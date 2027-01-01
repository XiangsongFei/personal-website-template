import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from './fixture.mjs'
import {withProjection} from '../../scripts/contact/reviewer-composition.mjs'
import {reviewerSQL} from '../../scripts/trial/eligibility.mjs'

test('change members and contact atomically while retaining the reviewer projection on PG17',async t=>{
 const f=await fixture(t)
 const state=()=>f.sql(`SELECT json_build_array(oid,proowner,prosrc,proacl,proconfig,
   pg_has_role(current_user,proowner,'SET'),has_schema_privilege(proowner,'cv_recruit','CREATE'))::text
   FROM pg_proc WHERE oid='cv_recruit.run(jsonb)'::regprocedure`)
 assert.throws(()=>withProjection('members','members','up'))
 assert.doesNotMatch(withProjection(),/SET LOCAL|UPDATE |ALTER /)
 const original=await state()
 await f.sql("SET ecv.sim_reviewer='simulation-review-v1-up';\n"+reviewerSQL('original','up'))
 const baseline=await state()
 await assert.rejects(f.sql(withProjection('contact','original','up')),{code:'P0001'})
 for(const [feature,variant,direction,target] of [
  ['contact','original','up','original-contact'],['contact','original','down','original'],
  ['members','original','up','members'],['contact','members','up','members-contact'],
  ['contact','members','down','members'],['members','original','down','original']
 ]){
  const sql=withProjection(feature,variant,direction)
  const ack="SET ecv.review_composition='rehearsal-"+feature+'-'+variant+'-'+direction+"';\n"
  const allow=feature==='contact'?"SET ecv.contact_release='confirmed-email-v1-"+direction+"';\n":
   "SET ecv.member_access='isolated-"+(direction==='up'?'apply':'revert')+"';\n"
  const before=await state()
  await assert.rejects(f.sql(ack+allow+sql.replace(/COMMIT;$/,'SELECT 1/0; COMMIT;')),{code:'22012'})
  assert.equal(await state(),before)
  await f.sql(ack+allow+sql)
  assert.equal(await f.sql(reviewerSQL(target)),'installed')
  await assert.rejects(f.sql(ack+allow+sql),{code:'42501'})
  assert.equal(await f.sql(reviewerSQL(target)),'installed')
 }
 assert.equal(await state(),baseline)
 await f.sql("SET ecv.sim_reviewer='simulation-review-v1-down';\n"+reviewerSQL('original','down'))
 assert.equal(await state(),original)
})
