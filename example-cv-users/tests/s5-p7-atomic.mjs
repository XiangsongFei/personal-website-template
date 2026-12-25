import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {productionFixture} from './s5-production-db.mjs';
import {projection,isolatedVisibility,authorizeLocalReader} from './fixtures/s5-visitor.mjs';
import {generalInstall,privateControl} from '../scripts/s5/general-install.mjs';
import {textCommand,emptyTextContent} from '../lib/editor/resume-text.ts';

test('P7 expired review, failed pointer insert and transaction replay on disposable local PG',async t=>{
 const f=await productionFixture(t),a=await f.register(randomUUID(),randomUUID()),target=a.target;
 await f.sql(f.install);await f.sql(generalInstall(f.actorHash));await f.sql(privateControl('enable-private'));
 await assert.rejects(f.sql(projection.replace(/COMMIT;\s*$/,'SELECT 1/0; COMMIT;')),{code:'22012'});
 assert.equal(await f.sql("SELECT to_regrole('ecv_s5_projection') IS NULL"),'t');
 await f.sql(projection);
 const call=(view_key,command=null)=>f.call(a,'s5_release',{target,view_key,command});
 const content=emptyTextContent('profile');content.translations.zh.name='林若';
 const cmd=textCommand({siteId:target,section:'profile',content,requestId:randomUUID(),expectedRevision:0});
 await f.call(a,'save_resume_text',{input:cmd,canonical:JSON.stringify(cmd)},true);
 const slug='lake-and-leaf';
 await call('reserve',{slug});
 await authorizeLocalReader(f);
 await isolatedVisibility(f);
 const basis={introduction:0,sections:Object.fromEntries((await call('source')).sections.map(row=>[row.section,row.revision]))};
 const preview=()=>call('review',{slug,contact:false,links:false,email:false,revision:0,basis});
 const confirmation=r=>({sourceVersionId:r.versionId,action:'publish',publicationRevision:0,requestId:randomUUID(),
     confirmation:{version:r.versionId,accept:true,languages:['zh','en']}});
 await f.sql(`CREATE FUNCTION public.expired_fixture() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
 BEGIN NEW.created_at:=clock_timestamp()-interval '16 minutes';RETURN NEW;END $$;
 CREATE TRIGGER inject_old BEFORE INSERT ON cv_product_private.s5_reviews FOR EACH ROW EXECUTE FUNCTION public.expired_fixture();`);
 const expired=confirmation(await preview());
 await assert.rejects(call('submit',expired),{code:'PT409'});
 await f.sql('DROP TRIGGER inject_old ON cv_product_private.s5_reviews');
 const current=confirmation(await preview());
 assert.notEqual(current.sourceVersionId,expired.sourceVersionId);
 await assert.rejects(call('submit',{...current,confirmation:expired.confirmation}),{code:'42501'});
 await f.sql(`CREATE FUNCTION public.late_failure() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
 BEGIN RAISE SQLSTATE 'PT503';END $$;
 CREATE TRIGGER inject_late AFTER INSERT ON cv_product_private.s5_addresses FOR EACH ROW EXECUTE FUNCTION public.late_failure();`);
 await assert.rejects(call('submit',current),{code:'PT503'});
 const {confirmation:ignored,...receipt}=current;
 assert.deepEqual(await call('receipt',receipt),{state:'unknown'});
 assert.equal((await call('status')).revision,0);
 await f.sql('DROP TRIGGER inject_late ON cv_product_private.s5_addresses');
 const ok=await call('submit',current);
 assert.deepEqual(await call('receipt',receipt),ok);
 assert.equal((await call('status')).revision,1);
 await f.sql(privateControl('stop-public'));
 await assert.rejects(f.sql("SELECT cv_s5_gate.current_site('lake-and-leaf')",'s5_visitor'),{code:'PT404'});
 assert.equal((await call('status')).revision,1);
});
