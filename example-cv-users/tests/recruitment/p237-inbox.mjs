import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fixture,facts} from './fixture.mjs';
test('P237 exact predecessor, four pages, labels, visibility and rollback',async t=>{
 const {sql,post,change,account,open}=await fixture(t);
 const read=id=>readFileSync('supabase/candidates/p237/'+id+'.review.sql','utf8');
 const state=()=>sql("SELECT json_build_array(oid,proowner,proacl,proconfig)::text FROM pg_proc WHERE oid='cv_recruit.inbox(uuid,uuid,jsonb)'::regprocedure");
 // Confirm the normal fixture account cannot install. DDL below is run only by
 // the disposable DB installer; every business operation still uses change/post.
 const original=await state();
 await assert.rejects(sql(read('down')),{code:'42501'});
 const install=dir=>sql(read(dir),true);
 await install('down');assert.equal(await state(),original);
 const page=(who,n)=>post(who,{op:'inbox',page:n});
 await open();const reviewer=await account('r');
 await sql("INSERT INTO cv_recruit.staff VALUES('"+reviewer.id+"','review',now()+interval '1 hour')");
 await change('a','saveDraft',{revision:0,spec:facts});
 await change('a','publishCard',{revision:1,consentVersion:1,agree:true,search:true,contact:true,preview:facts,show:Object.keys(facts)});
 for(const who of ['b','c']){
  const {org}=await change(who,'createOrg',{name:'Company '+who});
  await change(who,'submitOrg',{org,revision:1});
  await change('r','approve',{org,revision:2,human:true});
  const card=(await post(who,{op:'browse',org,page:0})).items[0];
  await change(who,'propose',{org,id:card.id,revision:card.revision,human:true});
 }
 const [last,first]=(await page('a',0)).rows;
 await change('a','block',{org:first.org});
 await sql(`INSERT INTO cv_recruit.intents(org,sender,recipient,handle,rev,state,seen,created)
 SELECT org,sender,recipient,handle,rev,'declined',true,now()-i*interval '1 hour'
 FROM cv_recruit.intents CROSS JOIN generate_series(1,37) i WHERE id='${last.id}';
 UPDATE cv_recruit.intents SET created=now()-interval '90 days' WHERE id='${first.id}'`);
 const before=await page('a',0);
 assert.equal(before.blockedCompanies,undefined);
 assert.ok(!before.rows.some(r=>r.org===first.org));
 await install('up');assert.equal(await state(),original);
 await assert.rejects(install('up'),{code:'P0001'});
 for(let n=0;n<4;n++){
  const data=await page('a',n);
  assert.deepEqual(data.blocked,[first.org]);assert.deepEqual(data.blockedCompanies,{[first.org]:first.company});
  assert.equal(data.rows.length,n<3?12:3);
 }
 assert.deepEqual((await page('b',0)).blockedCompanies,{});
 assert.deepEqual((await page('a',20)).rows,[]);
 assert.deepEqual((await page('a',0)).rows,before.rows);
 await change('b','unblock',{org:first.org},403);
 await sql("UPDATE cv_recruit.orgs SET label='New Studio' WHERE id='"+first.org+"'");
 assert.equal((await page('a',0)).blockedCompanies[first.org],'New Studio');
 await sql("UPDATE cv_recruit.orgs SET expires=now()-interval '1 hour' WHERE id='"+first.org+"'");
 assert.equal((await page('a',0)).blockedCompanies[first.org],null);
 await install('down');assert.equal(await state(),original);
 const fallback=await page('a',0);
 assert.equal(fallback.blockedCompanies,undefined);assert.deepEqual(fallback.blocked,[first.org]);
 await install('up');await change('a','unblock',{org:first.org});
 assert.deepEqual((await page('a',0)).blockedCompanies,{});
});
