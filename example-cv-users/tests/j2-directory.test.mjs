import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { directoryDiff, normalizeDirectory, readDirectory, transitionEvidence,
  upgradeObserver, globalDirectory } from '../scripts/j2/directory.mjs';
import { operationMeter, profileLimits } from '../scripts/j2/native.mjs';
import { assertRecoveryIdentities, backupShape, runFoundationRecovery, stageVerifiedBackup } from '../scripts/j2/native-recovery.mjs';

const witness = { run: 'j2-b-0123456789abcdef', database: 'ecv_s49_r02', socket: '/private/tmp/sample',
  identity: '1'.repeat(64), actor: 'supabase_admin', role: 'supabase_admin', local: true, readOnly: true };
const catalog = [
  ['database', [], { owner: 'supabase_admin' }],
  ['schema', ['public'], 'postgres'],
  ['role', ['postgres'], { rolcanlogin: false }],
  ['relation', ['public', 'a'], { owner: 'postgres', rls: true, forceRls: true }],
  ['index', ['public', 'a_idx'], { valid: true, ready: true, definitionSha: 'a' }],
  ['constraint', ['public', 'relation', 'a', 'fk'], { validated: true, deferrable: true }],
  ['acl', ['column', 'public', 'a', 'label'], [['postgres','reader','SELECT',false]]],
  ['acl', ['default', 'postgres', null, 'r'], [['postgres','reader','SELECT',false]]],
  ['membership', ['a', 'b', 'postgres'], [false, true, true]],
  ['policy', ['public', 'a', 'p'], { usingSha: 'a' }],
  ['sequence', ['public', 'seq'], { start: '1' }],
  ['authorityGuard', [], { subscriptions: 0, replicationSlots: 0, foreignWrappers: 0, foreignServers: 0, userMappings: 0, foreignTables: 0 }],
  ['eventTrigger', ['ddl_event'], { enabled: 'O' }],
  ['publication', ['history'], { update: false }],
  ['acl', ['parameter', 'session_replication_role'], [['postgres','reader','SET',false]]],
];
const snapshot = (rows = catalog, pin = witness) => normalizeDirectory({ rows, witness: pin }, pin);

for (const [label, index, variant] of [
  ['index missing', 4, undefined], ['index invalid', 4, { valid: false }], ['index definition', 4, { definitionSha: 'b' }],
  ['constraint missing', 5, undefined], ['constraint attributes', 5, { deferrable: false }],
  ['ownership', 3, { owner: 'reader' }], ['FORCE RLS', 3, { forceRls: false }],
  ['column ACL', 6, []], ['default ACL', 7, []], ['membership', 8, [false,false,true]], ['RLS policy', 9, { usingSha: 'b' }],
  ['event trigger enablement', 12, { enabled: 'A' }], ['publication permission', 13, { update: true }], ['parameter ACL', 14, []],
]) {
  test('directory detects ' + label, () => {
    const changed = structuredClone(catalog);
    if (variant === undefined) changed.splice(index, 1);
    else changed[index][2] = variant;
    const diff = directoryDiff(snapshot(), snapshot(changed));
    assert.equal(diff.length, 1);
    assert.deepEqual(diff[0].key, catalog[index][1]);
    assert.notEqual(snapshot(changed).sha256, snapshot().sha256);
  });
}
test('logical digest ignores physical witness and input row order, but validates witness', () => {
  const other = { ...witness, identity: '2'.repeat(64), socket: '/private/tmp/other' };
  assert.equal(snapshot([...catalog].reverse(), other).sha256, snapshot().sha256);
  assert.throws(() => normalizeDirectory({ rows: catalog, witness: other }, witness), /J2_DIRECTORY_TARGET/);
  assert.throws(() => snapshot([...catalog, catalog[0]]), /J2_DIRECTORY_DUPLICATE/);
});
test('read-only sequence result preserves setval with is_called false and refuses missing or extra state', () => {
  const sequence = ['sequenceState', ['public', 'seq'], { lastValue: '9223372036854775807', isCalled: false }];
  const output = rows => JSON.stringify({ rows: catalog, witness }) + '\n' + JSON.stringify(rows) + '\n';
  assert.deepEqual(readDirectory(output([sequence]), witness, true).rows.find(row => row[0] === 'sequenceState'), sequence);
  assert.throws(() => readDirectory(output([]), witness, true), /J2_DIRECTORY_SEQUENCE/);
  assert.throws(() => readDirectory(output([sequence]), witness, false), /J2_DIRECTORY_OUTPUT/);
});
test('approved transition binds every change and captures evidence of unexpected changes before stopping', () => {
  const before = snapshot();
  const changed = [...catalog, ['schema', ['added'], 'postgres']];
  const after = snapshot(changed);
  const { entries, ...transition } = transitionEvidence('sql-01', before, after);
  const steps = [{ id: 'legacy-baseline' }, { id: 'sql-01', source: 'example.sql' }];
  const policy = [{ step: 'legacy-baseline', sha256: before.sha256 }, transition];
  const evidence = {};
  const save = (name, payload) => { evidence[name] = payload; };
  let input = [before, after];
  const valid = upgradeObserver(policy, steps, () => input.shift(), save);
  valid('legacy-baseline');
  valid('sql-01');
  assert.deepEqual(evidence['upgrade-01-diff'].changes, entries);
  input = [before, snapshot(changed.filter(row => row !== catalog[4]))];
  const invalid = upgradeObserver(policy, steps, () => input.shift(), save);
  invalid('legacy-baseline');
  assert.throws(() => invalid('sql-01'), /J2_DIRECTORY_TRANSITION/);
  assert.equal(evidence['upgrade-01-diff'].changes.length, 2);
});
test('unknown subscriptions or foreign authorities are rejected without exposing connection metadata', () => {
  const rows = structuredClone(catalog);
  rows.find(row => row[0] === 'authorityGuard')[2].subscriptions = 1;
  assert.throws(() => snapshot(rows), /J2_DIRECTORY_OUT_OF_SCOPE_AUTHORITY/);
});
test('global role shape comparison includes roles and ACLs outside a database archive', () => {
  const before = globalDirectory(snapshot());
  assert.equal(before.rows.some(([kind]) => kind === 'membership'), true);
  assert.equal(before.rows.some(([kind]) => kind === 'relation'), false);
  assert.equal(directoryDiff(before, globalDirectory(snapshot(catalog.filter(row => row !== catalog[8])))).length, 1);
});
test('normal directory observation exhaustion leaves full independent cleanup reserve', () => {
  const budget = profileLimits('legacy');
  const counts = { normal: {}, close: {} };
  const charge = operationMeter(budget, counts, () => 1, () => true);
  for (let n = 0; n < budget.normal.observeSql; n++) charge('normal', 0, 'observeSql');
  assert.throws(() => charge('normal', 0, 'observeSql'), /J2_BUDGET_STOP/);
  for (let n = 0; n < budget.close.observeSql; n++) charge('close', 0, 'observeSql');
  assert.throws(() => charge('close', 0, 'observeSql'), /J2_BUDGET_STOP/);
  assert.equal(counts.normal.observeSql, budget.normal.observeSql);
});
test('backup staging verifies source and destination bytes', t => {
  const folder = mkdtempSync(join(realpathSync(tmpdir()), 'ecv-j2-test-backup-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const backup = join(folder, 'a'), stage = join(folder, 'b');
  writeFileSync(backup, 'PGDMPfixture', { mode: 0o600 });
  const expected = backupShape(backup);
  assert.throws(() => stageVerifiedBackup(backup, { ...expected, sha256: '9'.repeat(64) }, stage), /J2_RECOVERY_BACKUP_CHANGED/);
  stageVerifiedBackup(backup, expected, stage);
  assert.deepEqual(readFileSync(stage), readFileSync(backup));
});
test('identical cluster or wrong database binding is rejected before archive dispatch', () => {
  const restore = { ...witness, run: witness.run.replace('j2-b-', 'j2-a-') };
  assert.throws(() => assertRecoveryIdentities(witness, restore), /J2_RECOVERY_SAME_CLUSTER/);
  assert.throws(() => assertRecoveryIdentities(witness, { ...restore, database: 'postgres' }), /J2_RECOVERY_PIN/);
  assertRecoveryIdentities(witness, { ...restore, identity: '2'.repeat(64) });
});
for (const [name, sourceClosed, sameCluster, restoreFailure, outcome, starts, dispatches] of [
  ['closed source and committed restore', true, false, null, 'C1_FOUNDATION_RECOVERY_PASS', 2, 1],
  ['unverified source close', false, false, null, 'CLEANUP_UNVERIFIED', 1, 0],
  ['same cluster', true, true, null, 'STOPPED', 2, 0],
  ['uncertain single-transaction response', true, false, 'J2_RESTORE_UNKNOWN', 'UNKNOWN', 2, 1],
]) {
  test('recovery controls: ' + name, async t => {
    const folder = mkdtempSync(join(realpathSync(tmpdir()), 'ecv-j2-test-recovery-'));
    t.after(() => rmSync(folder, { recursive: true }));
    const backup = join(folder, 'a');
    writeFileSync(backup, 'PGDMPfixture', { mode: 0o600 });
    const calls = [];
    const createDriver = ({ run, legacy }) => {
      const identity = legacy || sameCluster ? '1'.repeat(64) : '2'.repeat(64);
      return {
        start() { calls.push('start-' + legacy); },
        pin: database => ({ database, run, identity, local:true }),
        bootstrapAuth() {}, checkpoint() {}, observeClosed() {}, verifyLegacyEvidence() {},
        recoveryPin: () => ({ database: 'ecv_s49_r02', run, identity, local:true }),
        captureRecovery: () => ({}), captureDirectory: () => snapshot(),
        recordDirectory() {}, dumpFoundation: () => backup, verifyRecovery() {},
        restoreFoundation(stage) {
          calls.push('restore');
          stage(join(folder, 'restore'));
          if (restoreFailure) throw Error(restoreFailure);
        },
        close() { calls.push('close-' + legacy); return { verified: !legacy || sourceClosed }; },
      };
    };
    const result = await runFoundationRecovery({ run: 'j2-c1-0123456789abcdef', plan: { entries: [] },
      inputs: {}, persist() {}, interrupted: () => false, evidence() {}, createDriver });
    assert.equal(result.outcome, outcome);
    assert.equal(calls.filter(call => call.startsWith('start-')).length, starts);
    assert.equal(calls.filter(call => call === 'restore').length, dispatches);
    assert.ok(starts === 1 || calls.indexOf('close-true') < calls.indexOf('start-false'));
    if (restoreFailure) assert.equal(result.failure, restoreFailure);
  });
}
