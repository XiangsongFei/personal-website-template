import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sha256} from '../j1-a/inputs.mjs';
import {literal} from '../j1-a/sql.mjs';
import {applyInstallPlan,loadInstallPlan} from '../j2/install-plan.mjs';
import {nativeInstallDriver} from '../j2/native.mjs';
import {j4InstallSHA} from '../j4/source-foundation.mjs';
import {j6aCatalogFence,j6aNativeTarget} from './native-target.mjs';

const metadata=['20261202071330_j5_closed_draft_metadata.sql','02-closed-appearance-service.sql',
  '03-closed-method-pairs-service.sql','04-closed-site-version-capture.sql',
  '05-closed-private-site-restore.sql','06-closed-private-workspace.sql'].map(name=>['j5',name]);
const release=[...metadata,['j6','01-closed-public-release.sql']];
const qualificationFile='03-closed-native-release-qualification.sql';

export function installJ6ReleaseQualification({run,foundation,charge,record}){
  const {target,identity,database}=foundation;
  assert.equal(target.root,j6aNativeTarget(run).root,'J6_A_QUALIFICATION_ROOT');
  const bytes=readFileSync(new URL('../../supabase/candidates/j6/'+qualificationFile,import.meta.url));
  charge({sql:1});
  target.queryDatabase(database,'BEGIN;\n'+j6aCatalogFence({run,identity})+'\n'+bytes+'\nCOMMIT;','supabase_admin');
  record({name:qualificationFile,sha256:sha256(bytes)});
}

export function createJ6AFoundation({run,config,tools,stock,charge,record,signal}){
  const owned=j6aNativeTarget(run);
  const plan=loadInstallPlan(config);
  assert.equal(plan.sha256,j4InstallSHA,'J6_A_FOUNDATION_PLAN');
  assert.equal(plan.entries.length,29,'J6_A_FROZEN_SQL_COUNT');
  const driver=nativeInstallDriver({run,inputs:{binding:{tools}},stock,save:record,j6aTarget:true,takeJ6A:charge,
    interrupted:()=>signal?.aborted===true});
  return {
    async install(){
      driver.start();
      const witness=await applyInstallPlan(plan,driver,{j6aTarget:true});
      const native=driver.closedFoundation();
      assert.equal(witness.database,owned.database,'J6_A_DATABASE');
      assert.equal(native.database,owned.database,'J6_A_DATABASE');
      assert.equal(native.target.root,owned.root,'J6_A_ROOT');
      assert.equal(native.target.socket,owned.socket,'J6_A_SOCKET');
      assert.equal(native.target.port,owned.postgresSocketPort,'J6_A_SOCKET_PORT');
      const pins=[];
      for(const [phase,name] of release){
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
          AND NOT has_function_privilege('anon','site_api.j6_current_public_release(text)','EXECUTE'));
        ROLLBACK;`).trim();
      assert.equal(closed,'t','J6_A_NATIVE_RELEASE_CLOSED');
      record({releaseClosed:true,extensionPins:pins,manifestSHA:plan.sha256});
      return {...native,owned,pins};
    },
    close:remove=>driver.close(remove),
  };
}
