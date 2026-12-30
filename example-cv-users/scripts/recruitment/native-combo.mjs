import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { stack } from '../../tests/recruitment/stack.mjs';
import { enrolled, envelope } from '../../tests/recruitment/native.mjs';
import { migration, facts } from '../../tests/recruitment/fixture.mjs';
import { localSignedReader } from '../../tests/fixtures/s5-p74-reader.mjs';
import { projection } from '../../tests/fixtures/s5-visitor.mjs';
import { TARGET } from '../../lib/config.ts';
import { renderAdminAi } from '../s36-hosted/render-admin-ai.mjs';
import { productionInstall } from '../s5/production-install.mjs';
import { generalInstall, privateControl } from '../s5/general-install.mjs';
import { p74Install, p74Control } from '../s5/p74-install.mjs';
import { p75Install, p75Control } from '../s5/p75-install.mjs';
import { p76Install, p76Control } from '../s5/p76-install.mjs';

const read = (name) =>
  readFileSync('supabase/candidates/' + name + '.sql', 'utf8');
async function setup(t) {
  let readSite;
  const server = await stack(t, {
    beforeRest: async ({ sql }) => {
      const settings = { projectRef: TARGET, serverVersionNum: 170012 };
      async function execute(step, ddl) {
        console.log('local stage', step);
        await sql(ddl);
      }
      await execute('offline meter definitions', renderAdminAi(settings).sql);
      // The V58 file dispatcher and the recruitment extension share the existing test stack.
      await execute(
        'history and local predecessor',
        `BEGIN;
   GRANT ecv_product_writer,ecv_product_request TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
   ${read('v58-owner-files/file-objects.closed')}
   CREATE POLICY fixture_runtime ON cv_v41_files.runtime TO postgres USING(singleton) WITH CHECK(singleton);
   GRANT CREATE ON SCHEMA cv_product_api TO ecv_product_writer;
   SET LOCAL ROLE ecv_product_writer;
   ${read('admin-history/history')}
   REVOKE ALL ON FUNCTION cv_product_api.private_text_history(uuid,text,text,bigint,bigint,uuid) FROM PUBLIC;
   GRANT EXECUTE ON FUNCTION cv_product_api.private_text_history(uuid,text,text,bigint,bigint,uuid) TO ecv_product_request;
   RESET ROLE;
   REVOKE CREATE ON SCHEMA cv_product_api FROM ecv_product_writer;
   GRANT CREATE ON SCHEMA cv_product_gate TO ecv_product_request;
   SET LOCAL ROLE ecv_product_request;
   ${read('v58-owner-files/dispatcher-file-cases')};
   RESET ROLE;
   REVOKE CREATE ON SCHEMA cv_product_gate FROM ecv_product_request;
   REVOKE ecv_product_writer,ecv_product_request FROM postgres GRANTED BY postgres RESTRICT;
   UPDATE cv_product_private.ai_runtime SET enabled=true,day_limit_nanos=90000000,month_limit_nanos=90000000;
   COMMIT;`,
      );
      const pin = (name) =>
        sql(
          `SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='${name}'::regprocedure`,
        );
      const actorHash = await pin('cv_product_private.actor(boolean)'),
        dispatchHash = await pin('cv_product_gate.dispatch(text,text)');
      if(process.env.ECV_SYNTHETIC_PHOTOS)await sql(`BEGIN;
 ALTER TABLE cv_v41_files.runtime ADD COLUMN history_enabled boolean NOT NULL DEFAULT false;
 ${read('j5-managed-history/ordinary-retention')}
 ${read('j5-managed-history/replace-file-reads')}
 COMMIT;`,true);
      await execute('private', productionInstall({ actorHash, dispatchHash }));
      await execute('workspace', generalInstall(actorHash));
      await execute('private control', privateControl('enable-private'));
      await execute('projection', projection);
      await execute('signed publication', p74Install(actorHash));
      console.log('isolated reader');
      readSite = (await localSignedReader(t, { sql })).read;
      for (const action of ['visitor-on', 'publish-on', 'path-on'])
        await execute(action, p74Control(action));
      await execute('address', p75Install(actorHash));
      await execute('rename', p75Control('on'));
      await execute('publication history', p76Install(actorHash));
      await execute('history controlled', p76Control(true));
      await execute('recruitment closed', migration);
      assert.equal(await pin('cv_product_private.actor(boolean)'), actorHash);
      assert.equal(
        await pin('cv_product_gate.dispatch(text,text)'),
        dispatchHash,
      );
    },
  });
  return { ...server, readSite };
}

import { setup as setupWorker } from '../../tests/recruitment/worker.mjs';
import {sampleText} from '../s47/full-text.mjs';
import {resumeTextPath} from '../../lib/editor/resume-text.ts';
import {savedPreviewPath} from '../../lib/editor/saved-preview.ts';
import {createHash} from 'node:crypto';
import {fixturePng,fixturePdf} from '../../tests/fixtures/private-assets.mjs';
test('one native PG stack, GoTrue, PostgREST, S5, file catalog and human-only recruitment',{timeout:process.env.ECV_INTERACTIVE==='dual'?3600000:135000},async t=>{
 assert.equal(process.env.ECV_FILE_TEST,'ordinary');
 const db=await setup(t);
 const a=await enrolled(db,'native-person'),b=await enrolled(db,'native-business'),r=await enrolled(db,'native-review');
 await db.sql(`UPDATE cv_recruit.rollout SET enabled=true,everyone=true;
 INSERT INTO cv_recruit.staff VALUES('${r.id}','review',now()+interval '1 hour');
 UPDATE cv_v41_files.runtime SET enabled=true WHERE singleton;`);
 const mf=await setupWorker(t,undefined,db);
 let person=await mf.session('native-person',false);
 const owner=await mf.session('native-business',false);
 const api=async(w,path,cmd)=>{
  const resp=await w.visit(path,cmd);console.log(path,cmd?.op??'read',resp.status);
  assert.equal(resp.status,200);return resp.json();
 };
 const change=(w,op,d)=>api(w,'/api/recruitment',{op,...d,request:randomUUID()});
 assert.notEqual(a.site,b.site);
 if(process.env.ECV_PILOT_CHECK==='1'){
  const digest=createHash('sha256').update('file-pilot-v1:'+a.id).digest('hex');
  const pilot=await setupWorker(t,undefined,db,undefined,false,{digest});
  const me=await pilot.session('native-person',false),other=await pilot.session('native-business',false);
  const catalog=await api(me,'/api/files');
  assert.ok(catalog.capabilities.png&&!catalog.capabilities.imageConsent);
  assert.equal(catalog.capabilities.pdf,false);
  assert.equal(catalog.capabilities.pngOnly,true);
  const untouched=await api(person,'/api/files');
  assert.ok(untouched.capabilities.pdf&&!untouched.capabilities.pngOnly);
  const document=await fixturePdf();
  for(const kind of ['pdf-zh','pdf-en']){
   const upload=await me.visit('/api/files/upload',document,'POST',{
    'Content-Type':'application/pdf','X-Asset-Kind':kind,'X-Asset-Name':'sample.pdf','X-Request-Id':randomUUID()});
   assert.equal(upload.status,404);
   const reference=await me.visit('/api/files/reference',{requestId:randomUUID(),expectedRevision:catalog.revision,slot:kind,assetId:null});
   assert.equal(reference.status,404);
  }
  assert.deepEqual(await api(me,'/api/files'),catalog);
  assert.equal(await db.sql('SELECT count(*) FROM cv_v41_files.assets'),'0');
  console.log('PNG-only scope: both PDF kinds stopped before reservation or assignment');
  for(const path of ['/dashboard/files','/api/files','/api/files/reference','/api/files/upload']){
   const response=await other.visit(path,path.endsWith('reference')||path.endsWith('upload')?{}:undefined);
   assert.equal(response.status,404,path);
  }
  const off=await setupWorker(t,undefined,db,undefined,false,{});
  const closed=await off.session('native-person',false);
  assert.equal((await closed.visit('/api/files')).status,404);
  assert.equal((await closed.visit('/dashboard/files')).status,404);
  person=await pilot.session('native-person',false);
  console.log('pilot matched, second account closed, missing binding closed');
 }
 const files=await api(person,'/api/files');
 assert.equal(files.siteId,a.site);assert.ok(files.capabilities.reference);
 assert.equal((await owner.visit('/api/files')).status,200);
 assert.ok(files.capabilities.png);
 const uploaded=await person.visit('/api/files/upload',fixturePng,'POST',{
  'Content-Type':'image/png','X-Asset-Kind':'avatar','X-Asset-Name':'example.png','X-Request-Id':randomUUID()});
 console.log('synthetic avatar upload',uploaded.status);
 assert.equal(uploaded.status,200);
 const {assetId}=await uploaded.json();assert.ok(assetId);
 const attach=async id=>{
  const current=await api(person,'/api/files');
  await api(person,'/api/files/reference',{requestId:randomUUID(),expectedRevision:current.revision,slot:'avatar',assetId:id});
  assert.equal((await api(person,'/api/files')).references.avatar,id??undefined);
 };
 await attach(assetId);
 assert.deepEqual((await api(owner,'/api/files')).references,{});
 const projects=sampleText('projects');
 while(projects.entries.length<10){
  const row=sampleText('projects').entries[0];row.position=projects.entries.length;
  row.translations.zh.title='本地项目 '+(row.position+1);
  projects.entries.push(row);
 }
 const saved=await api(person,resumeTextPath+'/save',{requestId:randomUUID(),siteId:a.site,section:'projects',expectedRevision:0,content:projects});
 assert.equal(saved.state,'saved');
 const preview=await api(person,savedPreviewPath);
 assert.equal(preview.snapshot.sections.find(x=>x.section==='projects').content.entries.length,10);
 const selected=projects.entries[9].id,slot='project:'+selected;
 const file=await person.visit('/api/files/upload',fixturePng,'POST',{
  'Content-Type':'image/png','X-Asset-Kind':'image','X-Asset-Name':'project.png','X-Request-Id':randomUUID()});
 assert.equal(file.status,200);
 const image=(await file.json()).assetId;assert.ok(image);
 const catalog=await api(person,'/api/files');
 assert.ok(catalog.projectIds.includes(selected));
 await api(person,'/api/files/reference',{requestId:randomUUID(),expectedRevision:catalog.revision,slot,assetId:image});
 assert.equal((await api(person,'/api/files')).references[slot],image);
 assert.equal((await api(owner,'/api/files')).siteId,b.site);
 assert.deepEqual((await api(owner,'/api/files')).references,{});
 if(process.env.ECV_SYNTHETIC_PHOTOS){
  const {verifyHd}=await import('./hd-check.mjs');
  await verifyHd({db,a,b,t,api,person,slot,legacy:image});
 }
 const details=await api(person,'/api/sites/publication/releases');
 assert.ok(details);
 const {org}=await change(owner,'createOrg',{name:'Fictional Studio'});
 await change(owner,'submitOrg',{org,revision:1});
 const review=await db.wire('/rpc/ecv_recruitment_v1','POST',await envelope(db,r,'recruitment_v1',{op:'approve',request:randomUUID(),org,revision:2,human:true}),r.token);
 assert.equal(review.status,200);
 await change(person,'saveDraft',{spec:facts,revision:0});
 await change(person,'publishCard',{preview:facts,show:Object.keys(facts),revision:1,consentVersion:1,search:true,contact:true,agree:true});
 const [target]=(await api(owner,'/api/recruitment',{op:'browse',org,page:0})).items;
 await change(owner,'propose',{org,id:target.id,revision:target.revision,human:true});
 const inbox=await api(person,'/api/recruitment',{op:'inbox',page:0});
 assert.equal(inbox.rows.length,1);
 if(process.env.ECV_INTERACTIVE==='dual'){
   const {run}=await import('../contact/local-demo.mjs');
   await run({db,mf,owner,org,change});return;
 }
 await change(person,'reply',{id:inbox.rows[0].id,decision:'accepted'});
 assert.equal((await api(person,'/api/files')).siteId,a.site);
 if(process.env.ECV_CONTACT_TEST==='pg'){
  const {verify}=await import('../contact/test-flow.mjs');
  const hr=await setupWorker(t,undefined,db,undefined,true);
  const enterprise=await hr.session('native-business',false);
  await verify({db,person,owner:enterprise,org,intent:inbox.rows[0].id,change,api,mf});
 }
 await attach(null);
 assert.equal((await api(person,'/api/files')).references[slot],image);
 assert.equal(await db.sql("SELECT state FROM cv_recruit.intents"),'accepted');
 assert.equal(await db.sql("SELECT count(*) FROM cv_recruit.tasks"),'0');
 assert.equal(await db.sql("SELECT count(*) FROM cv_recruit.usage"),'0');
});
