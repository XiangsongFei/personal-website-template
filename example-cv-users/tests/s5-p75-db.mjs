import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {localSignedReader,protectSyntheticSessions} from './fixtures/s5-p74-reader.mjs';
import {productionFixture} from './s5-production-db.mjs';
import {projection} from './fixtures/s5-visitor.mjs';
import {generalInstall,privateControl} from '../scripts/s5/general-install.mjs';
import {p74Install,p74Control} from '../scripts/s5/p74-install.mjs';
import {p75Install,p75Control} from '../scripts/s5/p75-install.mjs';
import {textCommand,emptyTextContent} from '../lib/editor/resume-text.ts';

const rpc=(f,user,view_key,command=null,target=user.target)=>f.call(user,'s5_release',{target,view_key,command});
const user=f=>f.register(randomUUID(),randomUUID());
const deny=(op,code='42501')=>assert.rejects(op,{code});

const cmd=(review,slug,visibility={})=>({action:'publish',requestId:randomUUID(),sourceVersionId:review.versionId,
 publicationRevision:review.revision,confirmation:{version:review.versionId,accept:true,languages:['zh','en'],
  contact:false,email:false,links:false,notice:'public-link-noindex-v1',slug,routeState:review.routeState,...visibility}});
async function save(f,u,revision,name){
 const content=emptyTextContent('profile');content.translations.zh.name=name;
 const input=textCommand({siteId:u.target,section:'profile',content,requestId:randomUUID(),expectedRevision:revision});
 return f.call(u,'save_resume_text',{input,canonical:JSON.stringify(input)},true);
}
async function review(f,u,slug,revision=0,visibility={},formal=true){
 const data=await rpc(f,u,'source');
 const basis={introduction:data.introduction.draft_revision,sections:Object.fromEntries(data.sections.map(row=>[row.section,row.revision]))};
 return rpc(f,u,'review',{slug,revision,basis,contact:false,links:false,email:false,...visibility,
   ...(formal?{purpose:'public-link-noindex-v1'}:{})});
}
async function setup(t){
 const f=await productionFixture(t);
 await f.sql(f.install);await f.sql(generalInstall(f.actorHash));await f.sql(privateControl('enable-private'));
 await f.sql(projection);
 await protectSyntheticSessions(f);

 return {...f,control:(...args)=>f.sql(p74Control(...args)),migration:p74Install(f.actorHash)};
}

test('P75 closed migration and atomic address move on disposable PG',async t=>{
 const f=await setup(t),a=await user(f),b=await user(f),priv=await user(f);
 await save(f,a,0,'Atlas public');
 await rpc(f,a,'reserve',{slug:'atlas'});
 await rpc(f,b,'reserve',{slug:'river'});
 await f.sql("UPDATE cv_product_private.s5_domains SET state='verified' WHERE slug='river'");
 await save(f,b,0,'River published');
 await rpc(f,priv,'reserve',{slug:'private-one'});
 await f.sql(f.migration);
 const {read}=await localSignedReader(t,f);
 await f.control('visitor-on');await f.control('publish-on');await f.control('path-on');await f.control('first-on');
 const pub=cmd(await review(f,a,'atlas'),'atlas');
 const bPub=cmd(await review(f,b,'river'),'river');
 await rpc(f,b,'submit',bPub);
 const river=await read('river','https://river.sites.example-cv.com');
 const receipt=await rpc(f,a,'submit',pub);
 const original=await read('atlas','https://sites.example-cv.com/atlas');
 await save(f,a,1,'Atlas private pending');
 const stale=cmd(await review(f,a,'atlas',1),'atlas');
 const migration=p75Install(f.actorHash);
 console.log('P75_PREDECESSOR_POINTER_HASH',await f.sql(`SELECT encode(sha256(convert_to(pg_get_expr(polwithcheck,polrelid),'UTF8')),'hex') FROM pg_policy WHERE polrelid='cv_product_private.s5_addresses'::regclass AND polname='p74_pointer'`));
 console.log('P75_PREDECESSOR_INTERLOCK_HASH',await f.sql(`SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='cv_product_private.s5_domain_interlock()'::regprocedure`));
 await deny(f.sql(migration.replace(f.actorHash,'a'.repeat(64))));
 await deny(f.sql(migration.replace('SELECT pg_advisory_xact_lock(3303,55);',`SELECT pg_advisory_xact_lock(3303,55);
 ALTER POLICY p74_pointer ON cv_product_private.s5_addresses WITH CHECK(false);`)));
 await deny(f.sql(migration.replace(/COMMIT;\s*$/,'SELECT 1/0; COMMIT;')),'22012');
 await f.sql(migration);
 await deny(f.sql(migration));
 assert.equal((await rpc(f,a,'rename-status')).enabled,false);
 const move=(oldSlug,slug,publicationRevision,snapshotId,oldState='reserved')=>({oldSlug,slug,oldState,publicationRevision,snapshotId,requestId:randomUUID(),accept:true});
 const first=move('atlas','atlas-new',1,original.snapshotId);
 await deny(rpc(f,a,'rename',first));
 assert.deepEqual(await read('atlas','https://sites.example-cv.com/atlas'),original);
 await f.sql(p75Control('on'));
 assert.equal((await rpc(f,a,'rename-status')).enabled,true);
 await deny(rpc(f,b,'rename',first,a.target));
 assert.equal((await rpc(f,a,'rename-check',{slug:'river'})).available,false);
 assert.equal((await rpc(f,a,'rename-check',{slug:'atlas-new'})).available,true);
 await deny(rpc(f,a,'rename',{...first,slug:'river'}),'PT409');
 await deny(rpc(f,a,'rename',{...first,publicationRevision:0}),'PT409');
 await deny(rpc(f,a,'rename',{...first,accept:false}),'22023');
 assert.deepEqual(await read('atlas','https://sites.example-cv.com/atlas'),original);
 // A rollback after the reservation edit must not retire the old name or
 // expose the new one. Inject an isolated statement failure on the pointer.
 await f.sql(`CREATE FUNCTION cv_product_private.p75_test_fault() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$ BEGIN IF NEW.slug='atlas-broken' THEN RAISE SQLSTATE 'PT409'; END IF; RETURN NEW; END $$;
 CREATE TRIGGER p75_test_fault BEFORE UPDATE ON cv_product_private.s5_addresses FOR EACH ROW EXECUTE FUNCTION cv_product_private.p75_test_fault();`);
 await deny(rpc(f,a,'rename',{...first,slug:'atlas-broken'}),'PT409');
 assert.deepEqual(await read('atlas','https://sites.example-cv.com/atlas'),original);
 assert.equal(await f.sql("SELECT count(*) FROM cv_product_private.s5_address_changes"),'0');
 await deny(read('atlas-broken','https://sites.example-cv.com/atlas-broken'),'PT404');
 await f.sql('DROP TRIGGER p75_test_fault ON cv_product_private.s5_addresses; DROP FUNCTION cv_product_private.p75_test_fault()');
 const result=await rpc(f,a,'rename',first);
 assert.equal(result.state,'confirmed');assert.equal(result.snapshotId,original.snapshotId);
 assert.deepEqual(await rpc(f,a,'rename-receipt',first),result);
 assert.deepEqual(await rpc(f,a,'rename',first),result);
 await deny(rpc(f,a,'rename',{...first,slug:'changed'}),'PT409');
 await deny(read('atlas','https://sites.example-cv.com/atlas'),'PT404');
 await deny(read('atlas-new','https://atlas-new.sites.example-cv.com'),'PT404');
 const moved=await read('atlas-new','https://sites.example-cv.com/atlas-new');
 assert.deepEqual({...moved,origin:original.origin},original);
 const status=await rpc(f,a,'details');
 assert.equal(status.slug,'atlas-new');assert.equal(status.status.revision,1);assert.equal(status.pendingChanges,true);
 assert.deepEqual(await rpc(f,a,'receipt',pub),receipt);
 await deny(rpc(f,a,'submit',stale),'PT409');
 assert.equal((await rpc(f,b,'rename-check',{slug:'atlas'})).available,false);
 const newcomer=await user(f);
 assert.equal((await rpc(f,newcomer,'check',{slug:'atlas'})).available,false);
 await deny(rpc(f,newcomer,'reserve',{slug:'atlas'}),'PT409');
 await deny(f.sql("SET ROLE authenticated; SELECT count(*) FROM cv_product_private.s5_address_changes",'authenticator'));
 await deny(f.sql("SET ROLE authenticated; SELECT cv_product_private.s5_rename_address(NULL,'rename-status',NULL)",'authenticator'));
 const bMove=move('river','river-path',1,river.snapshotId,'verified');
 await rpc(f,b,'rename',bMove);
 await deny(read('river','https://river.sites.example-cv.com'),'PT404');
 assert.deepEqual({...await read('river-path','https://sites.example-cv.com/river-path'),origin:river.origin},river);
 await deny(read('river-path','https://river-path.sites.example-cv.com'),'PT404');
 const privateMove=move('private-one','private-two',0,null);
 await rpc(f,priv,'rename',privateMove);
 await deny(read('private-two','https://sites.example-cv.com/private-two'),'PT404');
 assert.equal((await rpc(f,priv,'details')).status.revision,0);
 await deny(rpc(f,priv,'reserve',{slug:'private-one'}),'PT409');
 const second=move('atlas-new','atlas-final',1,original.snapshotId);
 await rpc(f,a,'rename',second);
 await deny(read('atlas-new','https://sites.example-cv.com/atlas-new'),'PT404');
 assert.equal((await read('atlas-final','https://sites.example-cv.com/atlas-final')).snapshotId,original.snapshotId);
 const updated=cmd(await review(f,a,'atlas-final',1),'atlas-final');
 assert.equal((await rpc(f,a,'submit',updated)).receipt.pointer.revision,2);
 const down={action:'withdraw',requestId:randomUUID(),sourceVersionId:null,publicationRevision:2};
 await rpc(f,a,'submit',down);
 await deny(read('atlas-final','https://sites.example-cv.com/atlas-final'),'PT404');
 const withdrawn=move('atlas-final','atlas-dormant',3,null);
 await rpc(f,a,'rename',withdrawn);
 await deny(read('atlas-dormant','https://sites.example-cv.com/atlas-dormant'),'PT404');
 assert.equal((await rpc(f,a,'details')).status.revision,3);
 const republish=cmd(await review(f,a,'atlas-dormant',3),'atlas-dormant');
 await rpc(f,a,'submit',republish);
 assert.equal((await read('atlas-dormant','https://sites.example-cv.com/atlas-dormant')).publicationRevision,4);
 // Exactly one of two distinct owners wins a simultaneous new label.
 const q=await user(f),j=await user(f);
 await rpc(f,q,'reserve',{slug:'race-first'});await rpc(f,j,'reserve',{slug:'race-second'});
 const race=await Promise.allSettled([rpc(f,q,'rename',move('race-first','race-winner',0,null)),rpc(f,j,'rename',move('race-second','race-winner',0,null))]);
 assert.equal(race.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(race.filter(x=>x.status==='rejected'&&x.reason.code==='PT409').length,1);
 assert.equal(await f.sql("SELECT count(*) FROM cv_product_private.s5_address_changes WHERE new_slug='race-winner'"),'1');
 await f.sql(p75Control('off'));
 assert.deepEqual(await rpc(f,a,'rename-receipt',first),result);
 assert.equal((await rpc(f,a,'rename-status')).enabled,false);
 assert.equal((await read('atlas-dormant','https://sites.example-cv.com/atlas-dormant')).publicationRevision,4);
 assert.equal(await f.sql("SELECT count(*) FROM cv_product_private.s5_address_changes"),'6');
});
