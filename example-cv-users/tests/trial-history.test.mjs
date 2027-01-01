import {test} from 'node:test';
import assert from 'node:assert/strict';
import {migration} from '../scripts/trial/native.mjs';

const slots=[
 ['RecoveryState','USERS_RECOVERY_STATE'],
 ['PortfolioGrants','ECV_GALLERY_STATE'],
 ['EnterpriseMaterialTrial','ECV_REVIEW_STATE'],
 ['CompanySite','ECV_COMPANY_STORE'],
 ['CompanyAddress','ECV_COMPANY_ADDRESSES'],
];
function existing(together=true){
 const pin={name:'synthetic-users',galleryTag:'local-gallery',trialTag:'local-trial',
   companyTags:together?['local-company']:['local-site','local-address']};
 const cfg={name:pin.name,tag:pin.trialTag,durable_objects:{bindings:slots.map(([class_name,name])=>({name,class_name}))},
   migrations:['users-v1',pin.galleryTag,pin.trialTag,...pin.companyTags].map((tag,i)=>({tag,
     new_sqlite_classes:slots.slice(i,together&&i===3?5:i+1).map(([name])=>name)}))};
 return {cfg,pin};
}
for(const together of [true,false])test('installed company classes are preserved without reinstallation · '+together,()=>{
 const {cfg,pin}=existing(together);
 const original=structuredClone(cfg);
 const want={name:cfg.name,fragmentOnly:true,remote:false,addBindings:[],appendMigrations:[],preserve:slots.map(v=>v[0]),activation:false};
 assert.deepEqual(migration(cfg,pin),want);
 assert.deepEqual(migration(cfg,pin),want);
 assert.deepEqual(cfg,original);
});
test('a declared full installation cannot silently degrade to legacy append mode',()=>{
 for(const edit of [
   x=>x.migrations.splice(2),x=>x.durable_objects.bindings.pop(),x=>x.migrations.pop(),
   x=>x.migrations[1].tag='unexpected',x=>x.migrations[3].tag='unknown',
   x=>x.migrations[3].new_sqlite_classes.reverse(),
   x=>x.migrations.reverse(),x=>x.durable_objects.bindings.reverse(),
   x=>x.migrations[1].tag=x.tag,x=>x.name='another-site',x=>x.tag='other',
   x=>x.durable_objects.bindings[3].name='OTHER',x=>x.durable_objects.bindings[2].script_name='other',
   x=>x.migrations[3].deleted_classes=['CompanySite'],x=>x.durable_objects.bindings[4]=x.durable_objects.bindings[3],
   x=>x.exports={CompanySite:{}},x=>x.durable_objects.extras=[],x=>x.migrations[3]=null,
   x=>{x.durable_objects.bindings.splice(2);x.migrations.splice(2);},
 ]){
   const {cfg,pin}=existing();edit(cfg);
   assert.throws(()=>migration(cfg,pin));
 }
 const {cfg,pin}=existing();
 assert.throws(()=>migration(cfg));
 for(const patch of [{galleryTag:'unexpected'},{trialTag:'unexpected'},{companyTags:['local-site']},
  {companyTags:[]},{companyTags:['local-company','local-address']},{name:'other'},{companyTags:['local-company'],extra:true}])
   assert.throws(()=>migration(cfg,{...pin,...patch}));
});

import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
test('inspect-history works without an active plan, browser, credentials or a remote target',()=>{
 const {cfg,pin}=existing();
 const dir=mkdtempSync(join(tmpdir(),'five-classes-'));
 const file=join(dir,'observed.json'),ref=join(dir,'approved.json');
 writeFileSync(file,JSON.stringify(cfg));writeFileSync(ref,JSON.stringify(pin));
 const inspect=()=>spawnSync(process.execPath,['scripts/trial/native.mjs','inspect-history',file],
   {encoding:'utf8',env:{ECV_TRIAL_HISTORY_PIN:ref}});
 const ok=inspect();
 assert.equal(ok.status,0);
 assert.deepEqual(JSON.parse(ok.stdout),{preserve:slots.map(v=>v[0]),append:0,bind:0,activation:false,remote:false});
 writeFileSync(file,JSON.stringify({...cfg,plan:{}}));
 const failed=inspect();
 assert.notEqual(failed.status,0);
 assert.equal(failed.stdout,'');
 assert.match(failed.stderr,/PROJECTION_REQUIRED/);
});
