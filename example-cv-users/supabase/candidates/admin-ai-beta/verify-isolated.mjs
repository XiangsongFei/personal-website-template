// Run in a freshly bootstrapped, local synthetic 17.12 lab only. See README.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {isAbsolute,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const replay=process.env.ECV_SYNTHETIC_REPLAY;
assert.ok(process.argv.includes('--synthetic-only')&&replay&&isAbsolute(replay));
const {connect,call,owner}=await import(pathToFileURL(resolve(replay,'native.mjs')).href);
const sql=f=>readFileSync(new URL(f,import.meta.url),'utf8');
const meter='gpt-6.2-sol-standard-30m-v1';
const db=await connect(),lab=await connect('lab');
const mark=s=>console.log('PASS',s);
const state=async()=> (await db.query(`
 SELECT f.oid, f.prosrc, f.proowner, f.proacl, f.proconfig, f.prosecdef,
   pg_get_functiondef('cv_product_gate.dispatch(text,text)'::regprocedure) dispatch,
   pg_has_role('postgres','ecv_product_writer','SET') temporary_role,
   has_schema_privilege('ecv_product_writer','cv_product_api','CREATE') temporary_create
 FROM pg_proc f WHERE f.oid='cv_product_api.owner_ai_admission(text,jsonb)'::regprocedure
`)).rows[0];
const receipts=async()=> (await db.query('SELECT * FROM cv_product_private.ai_receipts ORDER BY uid,request_id')).rows;
const cfg=(day,month,limit,cooldown)=>db.query(`
 UPDATE cv_product_private.ai_runtime SET enabled=$1,day_limit_nanos=$2,month_limit_nanos=$3,
 per_account_daily_limit=$4,min_request_interval_seconds=$5 WHERE singleton
`,[day!==0,day,month,limit,cooldown]);
const mint=()=>({requestId:randomUUID(),fingerprint:'a'.repeat(64),binding:null,mode:'translate',meter});
const admit=(user,action,args)=>call(user.claims,'owner_ai_admission',{action,args});
async function settle(user,request,permit){
 const {requestId,fingerprint}=request;
 assert.equal((await admit(user,'finish',{requestId,fingerprint,permit,state:'complete',inputTokens:100,outputTokens:25,meter})).state,'settled');
}
try{
 const w=(await db.query(`SELECT current_setting('server_version_num') AS engine,ssl,inet_server_addr() AS host,
   (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) super
   FROM pg_stat_ssl WHERE pid=pg_backend_pid()`)).rows[0];
 assert.deepEqual(w,{engine:'170012',ssl:true,host:'127.0.0.1',super:false});
 assert.deepEqual(await receipts(),[],'new synthetic lab is required');
 const a=await owner(), b=await owner();
 const start=await state();
 const closed=(await db.query('SELECT enabled,day_limit_nanos,month_limit_nanos FROM cv_product_private.ai_runtime WHERE singleton')).rows[0];
 assert.deepEqual(closed,{enabled:false,day_limit_nanos:'0',month_limit_nanos:'0'});
 await db.query(sql('01-upgrade.review.sql'));
 const installed=await state();
 assert.notEqual(installed.prosrc,start.prosrc);
 assert.deepEqual({...installed,prosrc:start.prosrc},start);
 assert.deepEqual((await db.query('SELECT per_account_daily_limit,min_request_interval_seconds FROM cv_product_private.ai_runtime WHERE singleton')).rows[0],
  {per_account_daily_limit:3,min_request_interval_seconds:20});
 mark('forward migration preserves privileges, dispatcher and default 3/20');

 await cfg(1e9,1e10,null,5);
 const requests=[mint(),mint()];
 const race=await Promise.all(requests.map(r=>admit(a,'reserve',r)));
 assert.deepEqual(race.map(x=>x.state).sort(),['concurrent','reserved']);
 const winner=race.findIndex(x=>x.state==='reserved');
 await settle(a,requests[winner],race[winner].permit);
 assert.equal((await admit(a,'reserve',mint())).state,'rate-limited');
 const age=()=>lab.query("UPDATE cv_product_private.ai_receipts SET started_at=least(started_at,clock_timestamp()-interval '6 seconds') WHERE uid=$1",[a.uid]);
 for(let i=0;i<3;i++){
  await age();
  const request=mint(), permit=await admit(a,'reserve',request);
  assert.equal(permit.state,'reserved');
  await settle(a,request,permit.permit);
 }
 await age();
 await cfg(1e9,1e10,3,5);
 assert.equal((await admit(a,'reserve',mint())).state,'quota');
 mark('one in flight, five-second cooldown and fourth request with NULL policy');

 await cfg(1e9,1e10,null,5);
 const expired=mint();
 assert.equal((await admit(a,'reserve',expired)).state,'reserved');
 await lab.query("UPDATE cv_product_private.ai_receipts SET started_at=clock_timestamp()-interval '121 seconds' WHERE request_id=$1",[expired.requestId]);
 assert.equal((await admit(a,'resolve',{requestId:expired.requestId,fingerprint:expired.fingerprint})).state,'unknown');
 assert.equal((await receipts()).find(r=>r.request_id===expired.requestId).charged_nanos,'90000000');
 mark('expired request becomes unknown without releasing its reservation');

 const costs=(await db.query("SELECT sum(charged_nanos) cost FROM cv_product_private.ai_receipts WHERE started_at>=date_trunc('day',now(),'UTC')")).rows[0];
 const day=Number(costs.cost);
 assert.ok(day>=90e6,'run away from UTC midnight to avoid timing ambiguity');
 await cfg(day+90e6,day+90e6+1,null,5);
 assert.equal((await admit(b,'reserve',mint())).state,'reserved');
 await age();
 assert.equal((await admit(a,'reserve',mint())).state,'quota');
 mark('alternate account shares the daily budget; exact reservation boundary works');

 const stop=async()=>cfg(0,0,null,5);
 await stop();
 assert.equal((await admit(a,'reserve',mint())).state,'closed');
 // Resolve the remaining synthetic pending state before rollback, like the production drain gate.
 await lab.query("UPDATE cv_product_private.ai_receipts SET started_at=clock_timestamp()-interval '121 seconds' WHERE state='pending'");
 const historical=await receipts();
 const entry=randomUUID();
 async function save(rev,label){
  const input={schema_version:1,request_id:randomUUID(),expected_draft_revision:rev,payload:{schema_version:1,entries:[
    {id:entry,position:0,translations:{zh:label+' 中文',en:label}}]}};
  const saved=await call(a.claims,'save_text_draft',{target:a.target,input,canonical_request:JSON.stringify({operation:'save_text_draft',...input})});
  assert.equal(saved.draft_revision,rev+1);
  const read=await call(a.claims,'read_introduction',{target:a.target});
  assert.equal(read.draft_revision,rev+1);assert.deepEqual(read.entries,input.payload.entries);
 }
 await save(0,'Before policy rollback');
 await db.query(sql('02-rollback.review.sql'));
 assert.deepEqual(await state(),start);
 assert.deepEqual(await receipts(),historical);
 await save(1,'After policy rollback');
 assert.deepEqual(await receipts(),historical);
 mark('closed stop, exact rollback and historic receipts; signed V41 save before and after rollback');
}finally{await db.end();await lab.end();}
