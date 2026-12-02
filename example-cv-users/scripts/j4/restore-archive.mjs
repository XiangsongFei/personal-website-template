import assert from 'node:assert/strict';
import {existsSync,lstatSync,readdirSync,realpathSync,rmdirSync} from 'node:fs';
import {join} from 'node:path';
import {sha256} from '../j1-a/inputs.mjs';
import {portClosed} from '../j1-a/target.mjs';
import {stageVerifiedBackup} from '../j2/native-recovery.mjs';
import {storageLogin,storageRole} from '../j2/native.mjs';
import {j4RecoveryFence,readJ4RecoveryCatalog,verifyJ4CatalogRecovery} from './catalog-recovery.mjs';
import {copyStoppedFileBackend} from './file-backup.mjs';

export async function restoreClosedJ4Archive({run,foundation,archive,nativeRun,sites,take,persist}){
  assert.match(run,/^j4-[a-f0-9]{16}$/,'J4_RESTORE_ARCHIVE_RUN');
  const root='/private/tmp/ecv-'+run;
  const {target,identity,database,closed}=foundation;
  assert.equal(target.root,root+'-restore');
  assert.equal(database,'ecv_s49_r02');
  assert.ok(closed.pinnedProject&&closed.zeroRefreshTokens&&closed.zeroStorageClients&&closed.zeroFileBuckets);
  assert.equal(existsSync(root),false,'J4_RESTORE_SOURCE_NOT_RETIRED');
  assert.ok(!existsSync(target.restSocket)&&await portClosed(19442)&&await portClosed(19443),'J4_RESTORE_ARCHIVE_ACTIVE_SERVICES');
  assert.notEqual(identity,archive.source.cluster,'J4_RESTORE_ARCHIVE_SAME_CLUSTER');
  assert.equal(archive.source.marker,run);
  assert.equal(archive.staged,join(root+'-backup','foundation.dump'));
  assert.equal(sha256(JSON.stringify(archive.source)),archive.proof.catalogSha256);
  const sql=input=>{take({sql:1});return target.queryDatabase(database,input).trim();};
  const fence=j4RecoveryFence({run,label:'restore',identity});
  sql(`BEGIN; ${fence}
    DO $closed$ BEGIN
      IF EXISTS(SELECT FROM site_data.sites) OR EXISTS(SELECT FROM auth.users)
        OR EXISTS(SELECT FROM storage.objects) OR EXISTS(SELECT FROM storage.buckets)
        OR EXISTS(SELECT FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid())
        OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('${storageLogin}','${storageRole}') AND rolcanlogin)
      THEN RAISE EXCEPTION 'J4_RESTORE_ARCHIVE_TARGET_NOT_EMPTY'; END IF;
    END $closed$;
    REVOKE ${storageRole} FROM ${storageLogin};
    COMMIT;`);
  const staged=join(target.root,'restore.dump');
  stageVerifiedBackup(archive.staged,archive.proof.database,staged);
  const receipt={marker:run+'-restore',identity,dumpSha256:archive.proof.database.sha256};
  take({restores:1});
  persist({restoreAttempt:{...receipt,state:'IN_FLIGHT'}});
  try{target.recoveryCommand('pg_restore',database,['--single-transaction','--exit-on-error','--clean','--if-exists',staged]);}
  catch{
    persist({restoreAttempt:{...receipt,state:'UNKNOWN'}});
    throw Error('J4_RESTORE_ARCHIVE_UNKNOWN');
  }
  const restored=JSON.parse(sql(readJ4RecoveryCatalog({run,label:'restore',identity,nativeRun,sites})));
  verifyJ4CatalogRecovery(run,archive.source,restored);
  persist({restoreAttempt:{...receipt,state:'CATALOG_VERIFIED'}});
  const destination=join(target.root,'objects');
  // The fresh migration may initialize its backend root before any object exists.
  if(existsSync(destination)){
    const rootInfo=lstatSync(destination);
    assert.ok(rootInfo.isDirectory()&&rootInfo.uid===process.getuid()&&!(rootInfo.mode&0o077)&&realpathSync(destination)===destination,
      'J4_RESTORE_ARCHIVE_BACKEND_SCOPE');
    const initial=readdirSync(destination);
    if(initial.length){
      assert.deepEqual(initial,[run],'J4_RESTORE_ARCHIVE_BACKEND_NOT_EMPTY');
      const tenant=join(destination,run);
      const info=lstatSync(tenant);
      assert.ok(info.isDirectory()&&info.uid===process.getuid()&&!(info.mode&0o077)&&realpathSync(tenant)===tenant,
        'J4_RESTORE_ARCHIVE_BACKEND_SCOPE');
      rmdirSync(tenant);
    }
    rmdirSync(destination);
  }
  const files=copyStoppedFileBackend(run,{source:join(root+'-backup','objects'),destination,committed:restored.rows,
    expected:archive.files.manifest});
  assert.equal(files.sha256,archive.proof.files.sha256,'J4_RESTORE_ARCHIVE_BYTES_CHANGED');
  persist({restoreAttempt:{...receipt,state:'RESTORED_BYTES_VERIFIED',filesSha256:files.sha256}});
  return {restored,files};
}
