import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {uuid} from '../../lib/business/protocol.mjs';
import {stageVerifiedBackup} from './native-recovery.mjs';
import {exportClosedBusinessSnapshot} from './business-recovery-snapshot.mjs';
import {readJ2BusinessRecovery} from './business-recovery-observations.mjs';
import {verifyJ2BusinessRecoveryPoint} from './business-recovery-point.mjs';

const database='ecv_s49_r02';
const independent=(source,restore)=>source.root!==restore.root&&source.socket!==restore.socket;
const fingerprint=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);

// Compose the exact closed source, stopped object backend, and distinct restore
// driver. This module opens no listener and has no standalone production CLI.
export async function recoverClosedBusinessPoint({pointId,siteIds,psql,source,restore,objects}){
  assert.ok(uuid(pointId)&&Array.isArray(siteIds)&&siteIds.length===2&&siteIds.every(uuid)&&siteIds[0]!==siteIds[1],
    'J2_C2_POINT_SCOPE');
  assert.ok(independent(source.target,restore.target),'J2_C2_SAME_TARGET');
  const observe=(target,parameters)=>readJ2BusinessRecovery({pointId,siteIds,...parameters,
    observe:input=>target.queryDatabase(database,input,'supabase_admin',{},true)});
  let primaryError;
  let sourceClose,restoreClose;
  try{
    assert.equal(await source.verifyStoppedStorage(),true,'J2_C2_SOURCE_STORAGE_ACTIVE');
    assert.equal(await restore.verifyStoppedStorage(),true,'J2_C2_RESTORE_STORAGE_ACTIVE');
    const exported=await exportClosedBusinessSnapshot({target:source.target,psql,
      observe:parameters=>observe(source.target,parameters)},async snapshot=>{
      const before=snapshot.observe('source-before');
      const sourceFiles=await objects.readSource(before.assets);
      const dump=snapshot.dump();
      const after=snapshot.observe('source-after');
      assert.equal(await source.verifyStoppedStorage(),true,'J2_C2_SOURCE_STORAGE_ACTIVE');
      return {before,after,dump,sourceFiles};
    });
    const {before,after,dump,sourceFiles}=exported.proof;
    const sourceDump=readFileSync(dump.path);
    const cluster=await restore.identity();
    assert.ok(fingerprint(cluster)&&cluster!==exported.cluster,'J2_C2_RESTORE_IDENTITY');
    const path=join(restore.target.root,'restore.dump');
    stageVerifiedBackup(dump.path,{bytes:dump.bytes,sha256:dump.sha256},path);
    await objects.stageRestored(before.assets,sourceFiles);
    sourceClose=await source.stop();
    assert.equal(sourceClose.verified,true,'J2_C2_SOURCE_CLOSE_UNVERIFIED');
    restore.target.recoveryCommand('pg_restore',database,['--exit-on-error','--single-transaction',path]);
    const restoreInput=readFileSync(path);
    const restored=observe(restore.target,{stage:'restore-closed',cluster,snapshotSHA256:exported.snapshotSHA256});
    const restoreFiles=await objects.readRestored(restored.assets);
    assert.equal(await restore.verifyStoppedStorage(),true,'J2_C2_RESTORE_STORAGE_ACTIVE');
    const verified=verifyJ2BusinessRecoveryPoint({id:pointId,sourceCluster:exported.cluster,restoreCluster:cluster,
      snapshotSHA256:exported.snapshotSHA256,siteIds,dumpSHA256:dump.sha256},
    {before,after,restored,originalDump:sourceDump,restoreInput,sourceFiles,restoreFiles});
    restoreClose=await restore.stop();
    assert.equal(restoreClose.verified,true,'J2_C2_RESTORE_CLOSE_UNVERIFIED');
    return {verified,sourceClose,restoreClose,snapshotSHA256:exported.snapshotSHA256};
  }catch(error){
    primaryError=error;
    throw error;
  }finally{
    // A failure is never a request to retry or to redispatch an original key.
    const close=await Promise.allSettled([
      Promise.resolve().then(()=>sourceClose??source.stop()),
      Promise.resolve().then(()=>restoreClose??restore.stop()),
    ]);
    const safe=close.every(result=>result.status==='fulfilled'&&result.value.verified===true);
    if(!safe)throw Error('J2_C2_CLEANUP_UNVERIFIED',{cause:primaryError});
  }
}
