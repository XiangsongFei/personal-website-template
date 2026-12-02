import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { checkedFile, safeEnv, sha256 } from '../j1-a/inputs.mjs';
import { digest, directoryDiff, globalDirectory } from './directory.mjs';
import { applyInstallPlan } from './install-plan.mjs';
import { nativeInstallDriver } from './native.mjs';

const maxBackup = 64 * 1024 ** 2;
const expectedTools = {
  pg_dump: 'efabfb08d10c793a36a1eb40a2017a3ce99303b76c3203c9268c825f24a3281d',
  pg_restore: '17d1029c8b0449fb76e59403253b2a88df12cd8d7e03c23c3a33c85a8ebe963a',
};

export function recoveryTools(psql) {
  return Object.fromEntries(Object.entries(expectedTools).map(([name, digest]) => {
    const path = join(dirname(psql.path), name);
    checkedFile(path, digest);
    const version = execFileSync(path, ['--version'], { env: safeEnv, encoding: 'utf8', timeout: 5000 }).trim();
    assert.equal(version, name + ' (PostgreSQL) 17.12', 'J2_RECOVERY_TOOL');
    return [name, { path, sha256: digest, version }];
  }));
}

export function backupShape(path) {
  const info = lstatSync(path);
  assert.ok(info.isFile() && info.uid === process.getuid() && info.size > 5 && info.size <= maxBackup,
    'J2_RECOVERY_BACKUP_SIZE');
  const bytes = checkedFile(path);
  assert.equal(bytes.subarray(0, 5).toString(), 'PGDMP', 'J2_RECOVERY_BACKUP_FORMAT');
  return { bytes: bytes.length, sha256: sha256(bytes) };
}

export function stageVerifiedBackup(path, expected, destination) {
  assert.deepEqual(backupShape(path), expected, 'J2_RECOVERY_BACKUP_CHANGED');
  writeFileSync(destination, checkedFile(path, expected.sha256), { flag: 'wx', mode: 0o400 });
  assert.deepEqual(backupShape(destination), expected, 'J2_RECOVERY_STAGED_BACKUP');
}

export function assertRecoveryIdentities(source, restore) {
  assert.ok(source.database === 'ecv_s49_r02' && restore.database === source.database
    && source.local === true && restore.local === true && /^j2-b-[0-9a-f]{16}$/.test(source.run)
    && /^j2-a-[0-9a-f]{16}$/.test(restore.run) && source.run.slice(5) === restore.run.slice(5), 'J2_RECOVERY_PIN');
  assert.notEqual(restore.identity, source.identity, 'J2_RECOVERY_SAME_CLUSTER');
}

export function assertCompleteRecoveryIdentities(source,restore){
  if(!/^j6-c-[0-9a-f]{16}$/.test(source.run))return assertRecoveryIdentities(source,restore);
  assert.equal(source.database,'ecv_s49_r02','J2_C2_JOINT_SOURCE_DATABASE');
  assert.equal(restore.database,source.database,'J2_C2_JOINT_RESTORE_DATABASE');
  assert.deepEqual([source.local,restore.local],[true,true],'J2_C2_JOINT_LOCAL_ONLY');
  assert.equal(restore.run,'j2-a-'+source.run.slice(-16),'J2_C2_JOINT_RESTORE_PIN');
  assert.match(source.identity,/^[a-f0-9]{64}$/);
  assert.match(restore.identity,/^[a-f0-9]{64}$/);
  assert.notEqual(source.identity,restore.identity,'J2_C2_JOINT_DIFFERENT_CLUSTER');
}

export function observeRecoveryParity(driver, label, before, after, failure) {
  const entries = directoryDiff(before, after);
  driver.recordDirectory(label, { changes: entries.length, sha256: digest(entries), entries });
  assert.equal(entries.length, 0, failure);
}

export async function runFoundationRecovery({ run, plan, inputs, stock, tools, persist, interrupted,
  evidence, createDriver = nativeInstallDriver }) {
  assert.match(run, /^j2-c1-[0-9a-f]{16}$/);
  const suffix = run.slice(-16);
  const checkpoints = { source: {}, restore: {} };
  const create = (role, label, legacy) => createDriver({
    run: 'j2-' + role + '-' + suffix, inputs, stock, recoveryTools: tools, legacy, interrupted, directory: evidence(label),
    save: change => { Object.assign(checkpoints[label], change); persist({ [label]: checkpoints[label] }); },
  });
  let source, restore, backup;
  const close = {};
  let outcome = 'STOPPED';
  let failure;
  try {
    source = create('b', 'source', true);
    source.start();
    await applyInstallPlan(plan, source, { legacy: true });
    const sourcePin = source.recoveryPin();
    const expected = source.captureRecovery();
    const sourceDirectory = source.captureDirectory(true);
    source.recordDirectory('pre-backup', sourceDirectory);
    const path = source.dumpFoundation();
    backup = backupShape(path);
    const afterBackup = source.captureDirectory(true);
    observeRecoveryParity(source, 'post-backup-diff', sourceDirectory, afterBackup, 'J2_BACKUP_SOURCE_CHANGED');
    persist({ backup, sourcePin });

    close.source = await source.close(false);
    assert.ok(close.source.verified, 'J2_SOURCE_CLOSE_UNVERIFIED');
    restore = create('a', 'restore', false);
    restore.start();
    await applyInstallPlan(plan, restore);
    const restorePin = restore.recoveryPin();
    assertRecoveryIdentities(sourcePin, restorePin);
    const provisioned = restore.captureDirectory(false);
    restore.recordDirectory('provisioned', provisioned);
    observeRecoveryParity(restore, 'pre-restore-global-diff', globalDirectory(sourceDirectory),
      globalDirectory(provisioned), 'J2_RECOVERY_GLOBAL_DRIFT');
    persist({ restorePin });
    restore.restoreFoundation(destination => stageVerifiedBackup(path, backup, destination));
    const restored = restore.captureDirectory(true);
    restore.recordDirectory('restored', restored);
    observeRecoveryParity(restore, 'post-restore-catalog-diff', sourceDirectory, restored, 'J2_RECOVERY_DIRECTORY_DRIFT');
    restore.verifyRecovery(expected);
    assert.ok(!interrupted(), 'J2_INTERRUPTED');
    outcome = 'C1_FOUNDATION_RECOVERY_PASS';
  } catch (error) {
    failure = error.message.split('\n')[0].match(/^(?:J1_A|J2)_[A-Z_0-9]+$/)?.[0] ?? 'J2_RECOVERY_STOP';
    if (['J2_RESTORE_UNKNOWN', 'J2_INSTALL_UNKNOWN', 'J2_RENAME_UNKNOWN'].includes(failure)) outcome = 'UNKNOWN';
  }
  for (const [name, driver] of [['restore', restore], ['source', source]]) {
    if (driver && !close[name]) {
      try { close[name] = await driver.close(false); }
      catch { close[name] = { verified: false }; }
    }
  }
  if (Object.values(close).some(value => !value.verified)) outcome = 'CLEANUP_UNVERIFIED';
  // Keep both halted directories and the checked backup as recovery evidence.
  return { outcome, failure, backup, close };
}
