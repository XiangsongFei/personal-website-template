import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { checkedFile, safeEnv, sha256 } from '../j1-a/inputs.mjs';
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

export async function runFoundationRecovery({ run, plan, inputs, stock, tools, persist, interrupted }) {
  assert.match(run, /^j2-c1-[0-9a-f]{16}$/);
  const suffix = run.slice(-16);
  const checkpoints = { source: {}, restore: {} };
  const create = (role, label, legacy) => nativeInstallDriver({
    run: 'j2-' + role + '-' + suffix, inputs, stock, recoveryTools: tools, legacy, interrupted,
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
    const path = source.dumpFoundation();
    backup = backupShape(path);
    persist({ backup, sourcePin });

    close.source = await source.close(false);
    assert.ok(close.source.verified, 'J2_SOURCE_CLOSE_UNVERIFIED');
    restore = create('a', 'restore', false);
    restore.start();
    await applyInstallPlan(plan, restore);
    const restorePin = restore.recoveryPin();
    assert.notEqual(restorePin.identity, sourcePin.identity, 'J2_RECOVERY_SAME_CLUSTER');
    persist({ restorePin });
    restore.restoreFoundation(destination => stageVerifiedBackup(path, backup, destination));
    restore.verifyRecovery(expected);
    assert.ok(!interrupted(), 'J2_INTERRUPTED');
    outcome = 'C1_FOUNDATION_RECOVERY_PASS';
  } catch (error) {
    failure = /^(?:J1_A|J2)_[A-Z_0-9]+$/.test(error.message) ? error.message : 'J2_RECOVERY_STOP';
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
