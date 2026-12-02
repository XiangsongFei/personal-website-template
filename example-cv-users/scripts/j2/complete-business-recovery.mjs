import assert from 'node:assert/strict';
import {join} from 'node:path';
import {uuid} from '../../lib/business/protocol.mjs';
import {checkedFile} from '../j1-a/inputs.mjs';
import {readJ2BusinessRecovery} from './business-recovery-observations.mjs';
import {verifyJ2BusinessRecoveryPoint} from './business-recovery-point.mjs';
import {exportClosedBusinessSnapshot} from './business-recovery-snapshot.mjs';
import {bindJ2JointRecoverySource} from './joint-recovery-source.mjs';
import {closedObjectTransfer} from './closed-object-transfer.mjs';
import {assertCompleteRecoveryIdentities,backupShape,stageVerifiedBackup} from './native-recovery.mjs';

// For owned, independently provisioned targets. The caller supplies a closed
// source with full business data and owns both targets' final shutdown.
export async function runJ2CompleteBusinessRecovery({pointId,siteIds,source,restore,psql,stock,persist,signal,take}){
  assert.ok(uuid(pointId)&&Array.isArray(siteIds)&&siteIds.length===2&&siteIds.every(uuid)&&siteIds[0]!==siteIds[1],
    'J2_C2_FULL_POINT_SCOPE');
  assert.ok(typeof persist==='function','J2_C2_FULL_EVIDENCE');
  const sourcePin=source.recoveryPin(),restorePin=restore.recoveryPin();
  assertCompleteRecoveryIdentities(sourcePin,restorePin);
  const recoverySource=sourcePin.run.startsWith('j6-c-')?
    await bindJ2JointRecoverySource({...sourcePin,target:source.target,take:source.take}):source;
  const objects=closedObjectTransfer({sourceRoot:source.target.root,restoreRoot:restore.target.root,tenant:sourcePin.run});
  const read=(target,expectedRun,values)=>readJ2BusinessRecovery({...values,pointId,siteIds,expectedRun,observe:target.observe});
  signal?.throwIfAborted();
  if(recoverySource.settleLeaseClock){
    const expiry=await recoverySource.settleLeaseClock(signal);
    await persist({stage:'source-lease-clock-settled',...expiry});
  }
  take?.({sql:1});
  const captured=await exportClosedBusinessSnapshot({target:recoverySource.target,sourceRun:sourcePin.run,psql,observe:values=>read(recoverySource,sourcePin.run,values)},witness=>{
    assert.equal(witness.cluster,sourcePin.identity,'J2_C2_FULL_SOURCE_TARGET');
    const before=witness.observe('source-before');
    const sourceFiles=objects.readSource(before.assets);
    signal?.throwIfAborted();
    take?.({backups:1});
    const dump=witness.dump(),after=witness.observe('source-after');
    assert.deepEqual(after,{...before,stage:'source-after'},'J2_C2_FULL_SOURCE_SNAPSHOT_DRIFT');
    return {before,after,dump,sourceFiles};
  });
  const {before,after,dump,sourceFiles}=captured.proof;
  const {path,...shape}=dump;
  const binding={id:pointId,sourceCluster:sourcePin.identity,restoreCluster:restorePin.identity,
    snapshotSHA256:captured.snapshotSHA256,siteIds,dumpSHA256:shape.sha256};
  const closedSummary=({gates,authority,domains,draftBases,assets,unknown})=>({gates,authority,domains,draftBases,assets,unknown});
  await persist({stage:'source-verified',binding,backupBytes:shape.bytes,tool:captured.tool,
    observed:closedSummary(before)});
  // No destination writes occur until the closed-state check and
  // the exact source and destination identities have passed again.
  signal?.throwIfAborted();
  assert.deepEqual(restore.recoveryPin(),restorePin,'J2_C2_FULL_RESTORE_TARGET_DRIFT');
  await restore.assertEmptyClosed();
  signal?.throwIfAborted();
  const staged=join(restore.target.root,'restore.dump');
  await restore.restoreFoundation(destination=>{
    assert.equal(destination,staged,'J2_C2_FULL_RESTORE_DESTINATION');
    stageVerifiedBackup(path,shape,destination);
  });
  signal?.throwIfAborted();
  assert.deepEqual(backupShape(staged),shape,'J2_C2_FULL_RESTORE_BACKUP_DRIFT');
  assert.deepEqual(restore.recoveryPin(),restorePin,'J2_C2_FULL_RESTORE_TARGET_DRIFT');
  const restored=read(restore,restorePin.run,{stage:'restore-closed',cluster:restorePin.identity,snapshotSHA256:captured.snapshotSHA256});
  objects.stageRestored(restored.assets,sourceFiles);
  const restoreFiles=objects.readRestored(restored.assets);
  const nativeBackend=sourcePin.run.startsWith('j6-c-')?objects.verifyNativeBackend(restored.assets,stock,take,signal):undefined;
  const verified=verifyJ2BusinessRecoveryPoint(binding,{before,after,restored,sourceFiles,restoreFiles,
    originalDump:checkedFile(path,shape.sha256),restoreInput:checkedFile(staged,shape.sha256)});
  await persist({stage:'restore-closed-verified',...verified,cluster:restorePin.identity,
    snapshotSHA256:captured.snapshotSHA256,observed:closedSummary(restored),...(nativeBackend?{nativeBackend}:{})});
  return verified;
}
