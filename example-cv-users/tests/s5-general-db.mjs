import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import {productionFixture} from './s5-production-db.mjs';
import {generalInstall,privateControl} from '../scripts/s5/general-install.mjs';
import {defaultPreviewAppearance} from '../lib/editor/preview-appearance.ts';
import {emptyTextContent,textCommand} from '../lib/editor/resume-text.ts';
const denied=p=>assert.rejects(p,{code:'42501'});
const rpc=(f,u,view_key,command=null,target=u.target)=>f.call(u,'s5_release',{target,view_key,command});
const style=(f,u,action='read',command=null)=>f.call(u,'s5_appearance',{target:u.target,action,command});
async function user(f){return f.register(randomUUID(),randomUUID());}
async function edit(f,u,rev,name){
 const content=emptyTextContent('profile');content.translations.en.name=name;
 const input=textCommand({siteId:u.target,section:'profile',content,expectedRevision:rev,requestId:randomUUID()});
 return f.call(u,'save_resume_text',{input,canonical:JSON.stringify(input)},true);
}
async function prepare(f,u,slug,revision=0){
 const data=await rpc(f,u,'source');
 return rpc(f,u,'review',{slug,contact:false,links:false,email:false,revision,
   basis:{introduction:data.introduction.draft_revision,sections:Object.fromEntries(data.sections.map(s=>[s.section,s.revision]))}});
}
test('fresh V60 install and general rollout reject partial and stale changes',async t=>{
 const f=await productionFixture(t);await f.sql(f.install);
 const install=generalInstall(f.actorHash);
 await t.test('rollback, wrong issuer and wrong predecessor',async()=>{
  await denied(f.sql(install.replace("project_ref='makwjnbubmrmopjhzror'","project_ref='wrong'")));
  await denied(f.sql(generalInstall('a'.repeat(64))));
  await assert.rejects(f.sql(install.replace(/COMMIT;\s*$/,'SELECT 1/0; COMMIT;')),{code:'22012'});
  assert.equal(await f.sql("SELECT to_regclass('cv_product_private.s5_policy') IS NULL AND NOT pg_has_role('postgres','ecv_product_writer','SET')"),'t');
 });
 await f.sql(install);await denied(f.sql(install));
 const a=await user(f),b=await user(f),c=await user(f);
 await denied(rpc(f,a,'status'));
 await f.sql(privateControl('enable-private'));
 await t.test('three live sessions, owner checks and clean empty workspace',async()=>{
  for(const u of [a,b,c]){
   assert.deepEqual((await rpc(f,u,'details')).reservation,{slug:null,state:'unclaimed',available:null});
   assert.equal((await rpc(f,u,'source')).sections.every(s=>s.revision===0),true);
   assert.equal((await style(f,u)).revision,0);
   for(const v of [a,b,c].filter(x=>x!==u))await denied(rpc(f,u,'source',null,v.target));
  }
  await edit(f,a,0,'Blue');await edit(f,b,0,'Orange');
  assert.equal((await rpc(f,c,'source')).sections.every(s=>s.revision===0),true);
 });
 await t.test('serialized reservation and preserved former address',async()=>{
  await assert.rejects(rpc(f,c,'reserve',{slug:'xiangsongfei'}),{code:'PT409'});
  await assert.rejects(rpc(f,c,'reserve',{slug:'admin'}),{code:'22023'});
  const results=await Promise.allSettled([a,b].map(u=>rpc(f,u,'reserve',{slug:'north-map'})));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.find(r=>r.status==='rejected').reason.code,'PT409');
  const second=results[0].status==='rejected'?a:b;
  await rpc(f,second,'reserve',{slug:'south-map'});
  assert.equal((await rpc(f,second,'reserve',{slug:'south-map'})).state,'reserved');
  assert.deepEqual(await rpc(f,c,'check',{slug:'north-map'}),{slug:null,state:'unclaimed',available:false});
  await denied(prepare(f,c,'north-map'));
 });
 await t.test('staff controls, budgets and revocation are independent of product access',async()=>{
  await f.sql(privateControl('suspend',b.claims.sub));await denied(rpc(f,b,'details'));
  assert.equal((await f.call(b,'get_my_site',{},true)).site.id,b.target);
  await rpc(f,a,'details');await f.sql(privateControl('resume',b.claims.sub));
  await rpc(f,b,'details');
  await f.sql('UPDATE cv_product_private.s5_policy SET hourly_styles=1');
  const save=n=>style(f,a,'save',{requestId:randomUUID(),expectedRevision:n,appearance:{...defaultPreviewAppearance,palette:'evergreen'}});
  await save(0);await assert.rejects(save(1),{code:'PT429'});
  assert.equal((await style(f,b)).revision,0);
  await f.sql(`SELECT cv_product_private.s5_test_session('${c.claims.sub}','${c.claims.session_id}',false)`,'s5_identity');
  await denied(rpc(f,c,'status'));
  await f.sql(privateControl('stop'));await denied(rpc(f,a,'source'));
  assert.equal((await edit(f,a,1,'After stop')).snapshot.revision,2);
 });
});
test('existing V60 owner, expired record, appearance and review persist',async t=>{
 const f=await productionFixture(t),original=await user(f);
 await f.sql(f.install);await f.grant(original.claims.sub,'private-60');
 await denied(f.sql(generalInstall(f.actorHash)));
 await wait(1100);
 const a=await f.register(original.claims.sub,randomUUID());
 await edit(f,a,0,'A name');
 await style(f,a,'save',{requestId:randomUUID(),expectedRevision:0,appearance:defaultPreviewAppearance});
 const review=await prepare(f,a,'xiangsongfei');assert.ok(review.versionId);
 await f.grant(a.claims.sub,'stop');
 await f.sql(generalInstall(f.actorHash));await denied(rpc(f,a,'details'));
 await f.sql(privateControl('enable-private'));
 assert.equal((await style(f,a)).revision,1);
 assert.equal((await rpc(f,a,'details')).reservation.slug,'xiangsongfei');
 assert.equal((await rpc(f,a,'details')).reservation.state,'verified');
 const other=await user(f);
 await assert.rejects(rpc(f,other,'reserve',{slug:'xiangsongfei'}),{code:'PT409'});
 await denied(rpc(f,other,'details',null,a.target));
 const cmd={action:'publish',requestId:randomUUID(),sourceVersionId:review.versionId,publicationRevision:0};
 await denied(rpc(f,a,'submit',cmd));
 await denied(rpc(f,a,'submit',{...cmd,confirmation:{accept:true,version:review.versionId,languages:['zh','en']}}));
 assert.equal(await f.sql('SELECT count(*) FROM cv_product_private.s5_private_admission'),'1');
});
