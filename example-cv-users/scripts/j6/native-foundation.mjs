import assert from 'node:assert/strict';
import {mkdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {replaceOnce,sha256} from '../j1-a/inputs.mjs';
import {literal} from '../j1-a/sql.mjs';
import {applyInstallPlan,loadInstallPlan} from '../j2/install-plan.mjs';
import {nativeInstallDriver} from '../j2/native.mjs';
import {j4InstallSHA} from '../j4/source-foundation.mjs';
import {j6CatalogFence,j6NativeTarget} from './native-target.mjs';

const metadata=['20261202071330_j5_closed_draft_metadata.sql','02-closed-appearance-service.sql',
  '03-closed-method-pairs-service.sql','04-closed-site-version-capture.sql',
  '05-closed-private-site-restore.sql','06-closed-private-workspace.sql'].map(name=>['j5',name]);
const release=[...metadata,['j6','01-closed-public-release.sql']];
const media=['j6','02-closed-public-media-lease.sql'];
const qualificationFile='03-closed-native-release-qualification.sql';

export function installJ6ReleaseQualification({run,foundation,charge,record}){
  const {target,identity,database}=foundation;
  assert.equal(target.root,j6NativeTarget(run).root,'J6_A_QUALIFICATION_ROOT');
  const bytes=readFileSync(new URL('../../supabase/candidates/j6/'+qualificationFile,import.meta.url));
  charge({sql:1});
  target.queryDatabase(database,'BEGIN;\n'+j6CatalogFence({run,identity})+'\n'+bytes+'\nCOMMIT;','supabase_admin');
  record({name:qualificationFile,sha256:sha256(bytes)});
}

export function installJ6ShareQualification({run,foundation,charge,record}){
  assert.match(run,/^j6-c-[a-f0-9]{16}$/,'J6_C_QUALIFICATION_RUN');
  const {target,identity,database}=foundation;
  const owned=j6NativeTarget(run);
  assert.equal(target.root,owned.root,'J6_C_QUALIFICATION_ROOT');
  assert.equal(database,owned.database);
  const name='04-closed-native-share-qualification.sql';
  const bytes=readFileSync(new URL('../../supabase/candidates/j6/'+name,import.meta.url));
  const executable=replaceOnce(bytes.toString('utf8'),'\nBEGIN;\n',
    '\nBEGIN;\n'+j6CatalogFence({run,identity})+'\n');
  charge({sql:1});
  target.queryDatabase(database,executable,'supabase_admin',{'ecv.j6_target':'j6-closed-local-candidate'});
  charge({sql:1});
  const closed=target.queryDatabase(database,`BEGIN READ ONLY;
    ${j6CatalogFence({run,identity})}
    SELECT NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role']) r
      JOIN pg_proc p ON p.oid IN ('site_api.j6_share_owner(uuid,text,text,text)'::regprocedure,
        'site_api.s411_share_owner(text,text,text)'::regprocedure,'site_private.j6_assert_share_site(uuid)'::regprocedure)
      WHERE has_function_privilege(r,p.oid,'EXECUTE'))
      AND NOT EXISTS(SELECT FROM site_private.pdf_share_grants WHERE revoked_at IS NULL)
      AND NOT EXISTS(SELECT FROM site_private.pdf_share_read_leases);
    ROLLBACK;`).trim();
  assert.equal(closed,'t','J6_C_QUALIFICATION_CLOSED');
  record({name,sha256:sha256(bytes),executionSHA:sha256(executable),closed:true});
}

export function createJ6AFoundation({run,config,tools,stock,charge,record,signal,recoverySource=false}){
  const owned=j6NativeTarget(run);
  assert.ok(!recoverySource||run.startsWith('j6-c-'),'J2_C2_SHARED_FOUNDATION_SCOPE');
  const withMedia=recoverySource||run.startsWith('j6-b-');
  const plan=loadInstallPlan(config);
  assert.equal(plan.sha256,j4InstallSHA,'J6_A_FOUNDATION_PLAN');
  assert.equal(plan.entries.length,29,'J6_A_FROZEN_SQL_COUNT');
  const driver=nativeInstallDriver({run,inputs:{binding:{tools}},stock,save:record,j6aTarget:true,takeJ6A:charge,businessRecoverySource:recoverySource,
    interrupted:()=>signal?.aborted===true});
  return {
    async install(){
      driver.start();
      if(recoverySource)mkdirSync(join(owned.root,'objects'),{mode:0o700});
      const witness=await applyInstallPlan(plan,driver,{j6aTarget:true});
      const native=driver.closedFoundation();
      assert.equal(witness.database,owned.database,'J6_A_DATABASE');
      assert.equal(native.database,owned.database,'J6_A_DATABASE');
      assert.equal(native.target.root,owned.root,'J6_A_ROOT');
      assert.equal(native.target.socket,owned.socket,'J6_A_SOCKET');
      assert.equal(native.target.port,owned.postgresSocketPort,'J6_A_SOCKET_PORT');
      const pins=[];
      for(const [phase,name] of withMedia?[...release,media]:release){
        signal?.throwIfAborted();
        const bytes=readFileSync(new URL('../../supabase/candidates/'+phase+'/'+name,import.meta.url));
        charge({sql:1});
        native.target.queryDatabase(owned.database,bytes.toString('utf8'),'supabase_admin',
          {['ecv.'+phase+'_target']:phase+'-closed-local-candidate'});
        pins.push({name,sha256:sha256(bytes),phase});
      }
      charge({sql:1});
      const closed=native.target.queryDatabase(owned.database,`BEGIN READ ONLY;
        SELECT (current_setting('j1a.run')=${literal(run)} AND current_setting('listen_addresses')=''
          AND current_setting('unix_socket_directories')=${literal(owned.socket)} AND inet_server_addr() IS NULL
          AND NOT EXISTS(SELECT FROM site_private.j6_runtime WHERE owner_enabled OR read_enabled)
          AND NOT EXISTS(SELECT FROM site_private.j6_release_material)
          AND NOT EXISTS(SELECT FROM site_private.s411_publication_runtime WHERE enabled)
          AND NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE write_enabled OR public_read_enabled OR outbox_enabled)
          AND NOT EXISTS(SELECT FROM auth.sessions)
          AND NOT has_function_privilege('authenticated','site_api.j6_owner_release(uuid,text,jsonb)','EXECUTE')
          AND NOT has_function_privilege('anon','site_api.j6_current_public_release(text)','EXECUTE')
          ${withMedia?`AND EXISTS(SELECT FROM site_private.j6_media_runtime
            WHERE singleton AND NOT enabled AND reader_uid IS NULL AND reader_sid IS NULL)
          AND NOT EXISTS(SELECT FROM site_private.j6_media_read_leases)
          AND NOT EXISTS(SELECT FROM pg_roles WHERE rolname='ecv_j6_media_reader'
            AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolinherit))
          AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role']) role
            WHERE has_function_privilege(role,'site_api.j6_public_image_lease(uuid,text,uuid,uuid,bigint,uuid,uuid,uuid)','EXECUTE'))`:''});
        ROLLBACK;`).trim();
      assert.equal(closed,'t','J6_A_NATIVE_RELEASE_CLOSED');
      record({releaseClosed:true,extensionPins:pins,manifestSHA:plan.sha256});
      return {...native,owned,pins};
    },
    close:remove=>driver.close(remove),
  };
}
