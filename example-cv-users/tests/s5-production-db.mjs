import {withActivityList} from './fixtures/s5-managed/activity.mjs';
// This test only uses an isolated throwaway PostgreSQL container. No external
// identity, project key, direct network connection or paid model is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {socketPredecessor} from './s5-pilot-binding.mjs';
import {productionInstall} from '../scripts/s5/production-install.mjs';
import {TARGET} from '../lib/config.ts';
import {jsonSQL} from '../scripts/s5/postgres-repository.mjs';
import {textCommand,emptyTextContent} from '../lib/editor/resume-text.ts';
import {defaultPreviewAppearance} from '../lib/editor/preview-appearance.ts';
import {setTimeout as sleep} from 'node:timers/promises';

const read=name=>readFileSync('supabase/candidates/'+name+'.sql','utf8');
const now=()=>Math.floor(Date.now()/1000);
const denied=op=>assert.rejects(op,{code:'42501'});
export async function productionFixture(t,filesFixture){
 const cases=read('admin-history/dispatch-case')+`
   WHEN 'owner_ai_admission' THEN RETURN cv_product_api.owner_ai_admission(args->>'action',args->'args');`;
 const fixture=await socketPredecessor(t,TARGET,cases,filesFixture);
 const {sql}=fixture;
 const secret=randomBytes(32).toString('hex');
 const meter=read('admin-ai/meter');
 const start=meter.indexOf('CREATE TABLE cv_product_private.ai_runtime'),end=meter.indexOf('SET LOCAL ROLE ecv_product_request;',start);
 assert.ok(start>0&&end>start);
 await sql(`BEGIN;
   UPDATE cv_product_private.runtime SET enabled=true;
   INSERT INTO cv_product_gate.signing_key VALUES(true,${jsonSQL(secret)}#>>'{}');
   GRANT USAGE ON SCHEMA cv_product_gate TO authenticated;
   GRANT EXECUTE ON FUNCTION public.ecv_account_text_v1(text,text) TO authenticated;
   ${meter.slice(start,end)}
   GRANT CREATE ON SCHEMA cv_product_api TO ecv_product_writer;
   SET LOCAL ROLE ecv_product_writer;
   ${withActivityList(read('admin-history/history'))}
   REVOKE ALL ON FUNCTION cv_product_api.private_text_history(uuid,text,text,bigint,bigint,uuid) FROM PUBLIC;
   GRANT EXECUTE ON FUNCTION cv_product_api.private_text_history(uuid,text,text,bigint,bigint,uuid) TO ecv_product_request;
   RESET ROLE;
   REVOKE CREATE ON SCHEMA cv_product_api FROM ecv_product_writer;
   SET LOCAL ROLE ecv_product_request;
   GRANT EXECUTE ON FUNCTION cv_product_gate.dispatch(text,text) TO authenticated;
   RESET ROLE;
   REVOKE ecv_product_request,ecv_product_writer FROM postgres GRANTED BY postgres RESTRICT;
   UPDATE cv_product_private.ai_runtime SET enabled=true,day_limit_nanos=900000000,month_limit_nanos=5000000000;
   COMMIT;`);
 async function register(uid,sid){
   const target=await sql(`SELECT cv_product_private.s5_test_session('${uid}','${sid}',true)`,'s5_identity');
   await sql(`INSERT INTO auth.users(id,email,email_confirmed_at) VALUES ('${uid}','synthetic@example.invalid',now()) ON CONFLICT DO NOTHING`);
   const iat=now();
   return {target,claims:{sub:uid,session_id:sid,iat,exp:iat+3600,iss:'https://'+TARGET+'.supabase.co/auth/v1',aud:'authenticated',role:'authenticated',is_anonymous:false,amr:[{method:'password',timestamp:iat}]}};
 }
 const grant=(uid,action)=>sql(`SET ecv.s5_uid='${uid}'; SET ecv.s5_action='${action}';`+read('s5-production/06-admission'));
 const send=async(claims,wire,product=false,role='authenticated')=>{
   const result=await sql(`BEGIN; SET LOCAL ROLE ${role}; SET LOCAL request.method='POST';
     DO $$ BEGIN PERFORM set_config('request.jwt.claims',(${jsonSQL(claims)})::text,true); END $$;
     SELECT public.${product?'ecv_account_text_v1':'ecv_s5_owner_v1'}(d->>'payload',d->>'proof')
      FROM (SELECT ${jsonSQL(wire)} d) q; COMMIT;`,'authenticator');
   return JSON.parse(result);
 };
 const call=(who,op,args,product=false,override={})=>{
   const {sub:uid,session_id:sid,iat}=who.claims;
   const payload=JSON.stringify({v:1,project:TARGET,uid,sid,iat,at:now(),nonce:randomUUID(),op,args,...override});
   return send(who.claims,{payload,proof:createHmac('sha256',secret).update(payload).digest('hex')},product);
 };
 return {...fixture,secret,register,grant,send,call,install:productionInstall(fixture)};
}

test('single-owner private production increment on live synthetic text, history and metering',async t=>{
 const {sql,grant,register,call,install,send}=await productionFixture(t);
 const a=await register(randomUUID(),randomUUID()),b=await register(randomUUID(),randomUUID());
 const {target}=a;
 const status=(who=a,site=who.target)=>call(who,'s5_release',{target:site,view_key:'details',command:null});
 const save=async(n)=>{
   const content=emptyTextContent('profile');content.translations.en.name='Example '+n;
   const input=textCommand({siteId:target,section:'profile',content,expectedRevision:n,requestId:randomUUID()});
   return call(a,'save_resume_text',{input,canonical:JSON.stringify(input)},true);
 };
 const history=()=>call(a,'private_text_history',{target,section:'profile',operation:'list'},true);
 const ai=()=>call(a,'owner_ai_admission',{action:'resolve',args:{requestId:randomUUID(),fingerprint:'a'.repeat(64)}},true);
 const old=()=>call(a,'read_resume_text',{target,section_key:'profile'},true);
 assert.equal((await save(0)).snapshot.revision,1);
 const before=await old(),previous=await history();
 assert.equal(previous.items.length,1);assert.equal((await ai()).state,'unknown');
 await t.test('wrong target and roles, and injected late exception leave original rights intact',async()=>{
   await denied(sql(install.replace("project_ref='"+TARGET+"'","project_ref='wrong'")));
   await denied(sql(install.replace('DO $check$',"GRANT ecv_product_writer TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres; DO $check$")));
   await assert.rejects(sql(install.replace(/COMMIT;\s*$/,'SELECT 1/0; COMMIT;')),{code:'22012'});
   assert.equal(await sql("SELECT to_regnamespace('cv_s5_gate') IS NULL AND NOT pg_has_role('postgres','ecv_product_writer','SET')"),'t');
 });
 await sql(install);
 await t.test('initially closed, repeat guarded, existing workspace and history intact',async()=>{
   await denied(sql(install));await denied(status());assert.deepEqual(await old(),before);
   assert.deepEqual(await history(),previous);assert.equal((await ai()).state,'unknown');
   assert.equal((await save(1)).snapshot.revision,2);
   assert.equal((await history()).items.length,2);
   await denied(send(a.claims,{payload:'{}',proof:'0'.repeat(64)},false,'anon'));
 });
 await grant(a.claims.sub,'private-60');
 await denied(status());await denied(grant(b.claims.sub,'private-60'));
 await sleep(1200);
 const live=await register(a.claims.sub,randomUUID()),other=await register(b.claims.sub,randomUUID());
 await t.test('fresh password + single workspace, invalid signatures and cross-site denial',async()=>{
   assert.equal((await status(live)).status.revision,0);
   await denied(status(other));await denied(status(live,other.target));
   await denied(send(live.claims,{payload:'{}',proof:'0'.repeat(64)}));
   await denied(call(live,'s5_release',{target,view_key:'source',command:null},false,{project:'wrong'}));
 });
 await t.test('appearance CAS, double read, private review, no transition to public',async()=>{
   const look={target,action:'save',command:{requestId:randomUUID(),expectedRevision:0,appearance:defaultPreviewAppearance}};
   assert.equal((await call(live,'s5_appearance',look)).snapshot.revision,1);
   assert.equal((await call(live,'s5_appearance',{...look,action:'receipt'})).snapshot.revision,1);
   const release=(view_key,command=null)=>call(live,'s5_release',{target,view_key,command});
   const data=await release('source');assert.deepEqual(await release('source'),data);
   const command={slug:'xiangsongfei',contact:false,email:false,links:false,revision:0,
    basis:{introduction:0,sections:Object.fromEntries(data.sections.map(s=>[s.section,s.revision]))}};
   await denied(release('review',{...command,slug:'other-name'}));
   const review=await release('review',command);
   assert.equal(review.origin,'https://xiangsongfei.sites.example-cv.com');
   for(const action of ['publish','withdraw'])await denied(release('submit',{action,requestId:randomUUID(),publicationRevision:0,sourceVersionId:action==='publish'?review.versionId:null}));
   assert.equal((await status(live)).status.snapshotId,null);
 });
 await t.test('stop independently, keep text and historical operations available',async()=>{
   await grant(a.claims.sub,'stop');await denied(status(live));
   assert.equal((await save(2)).snapshot.revision,3);
   assert.equal((await history()).items.length,3);assert.equal((await ai()).state,'unknown');
   assert.equal(await sql("SELECT NOT pg_has_role('postgres','ecv_product_writer','SET') AND NOT pg_has_role('postgres','ecv_product_request','SET') AND to_regprocedure('public.ecv_s5_public_v1(text,text)') IS NULL"),'t');
 });
});
