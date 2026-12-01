import assert from 'node:assert/strict';
import { mkdirSync, rmdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { app, checkedFile, freeGiB, inspect, privateRoot, sha256 } from '../j1-a/inputs.mjs';
import { closeTransport, localBridge } from '../j1-a/sql.mjs';
import { candidateArgs, candidatePins, loadPinned, privateJson, createReceipt, verifyApproval } from '../shared/joint-local-candidate.mjs';

const root = join(app, '.runtime/s3-s4-joint/J2');
const executable = ['scripts/j2/install-plan.mjs', 'scripts/j2/stock-storage.mjs', 'scripts/j2/native.mjs', 'scripts/j2/directory.mjs'];
const observerFile = 'scripts/j2/directory.sql';
const policyFile = 'scripts/j2/directory-policy.json';
const legacySource = 'scripts/j2/legacy.mjs';
const profiles = {
  empty: ['J2-A-EMPTY-JOINT-CLOSED', 'A', /^j2-a-[0-9a-f]{16}$/],
  legacy: ['J2-B-LEGACY-FORWARD-CLOSED', 'B', /^j2-b-[0-9a-f]{16}$/],
  recovery: ['J2-C1-FOUNDATION-RECOVERY-CLOSED', 'C1', /^j2-c1-[0-9a-f]{16}$/],
};

async function main() {
  const args = candidateArgs(process.argv.slice(2));
  const config = privateJson(args.configuration, root);
  const profile = config.profile ?? 'empty';
  assert.ok(['empty', 'legacy', 'recovery'].includes(profile), 'J2_PROFILE');
  const legacy = profile === 'legacy';
  const recovery = profile === 'recovery';
  const [scope, batch, runPattern] = profiles[profile];
  assert.equal(dirname(config.text), privateRoot, 'J2_TEXT_BINDING');
  assert.equal(dirname(config.outbox), root, 'J2_OUTBOX_BINDING');
  const approval = args.approval ? privateJson(args.approval, root, args.approvalSHA) : null;
  const inputs = inspect(config);
  const disks = { startupGiB: recovery ? 9 : 8, operatingGiB: 6 };
  assert.ok(freeGiB(app) >= disks.startupGiB && freeGiB('/private/tmp') >= disks.startupGiB, 'J2_DISK_FLOOR');
  const pins = candidatePins(['scripts/j2', 'scripts/j1-a', 'scripts/shared/joint-local-candidate.mjs']);
  const [{ loadInstallPlan, applyInstallPlan }, { stockStorageInputs }, { nativeInstallDriver, profileLimits, fixtureCloseSql, stockBootstrapSql },
    { directoryStages, validatePolicy, evidenceWriter }] =
    await loadPinned(pins, executable);
  const plan = loadInstallPlan(config);
  const stock = stockStorageInputs(config.storageSource);
  const recoveryModule = recovery ? (await loadPinned(pins, ['scripts/j2/native-recovery.mjs']))[0] : null;
  const recoveryTools = recoveryModule?.recoveryTools(inputs.binding.tools.psql);
  const observerBytes = checkedFile(join(app, observerFile));
  const policyBytes = checkedFile(join(app, policyFile));
  const policy = JSON.parse(policyBytes);
  const stages = directoryStages(plan, {
    baseline: { source: 'M1–M7, GoTrue migration, closed local auth bridge and legacy fixture seed', sha256: plan.sha256,
      rationale: 'Record the old catalog after the two legacy site fixtures and before the first forward migration.' },
    stock: { source: 'Stock Storage v1.98.0 tenant migrations and native.mjs:stockBootstrapSql',
      sha256: sha256(JSON.stringify({ archive: stock.binding.archiveSha, bootstrap: sha256(stockBootstrapSql) })),
      rationale: 'Install the bound native Storage schema and the local roles it needs.' },
    transport: { source: 'scripts/j1-a/sql.mjs:closeTransport', sha256: sha256(closeTransport),
      rationale: 'Revoke temporary foundation transport privileges.' },
    fixtures: { source: legacySource, sha256: pins[legacySource],
      rationale: 'Insert only revision-zero reference fixture data; directory changes are disallowed.' },
    closure: { source: 'scripts/j2/native.mjs:fixtureCloseSql', sha256: sha256(fixtureCloseSql),
      rationale: 'Revoke login on every temporary fixture role.' },
  });
  assert.equal(policy.installPlan, plan.sha256, 'J2_DIRECTORY_PLAN');
  assert.equal(policy.storageArchive, stock.binding.archiveSha, 'J2_DIRECTORY_STORAGE');
  validatePolicy(policy.phases, stages);
  const directoryBinding = { observer: { path: observerFile, sha256: sha256(observerBytes) },
    policy: { path: policyFile, sha256: sha256(policyBytes) }, stages };
  function bindingFor(profile) {
    const isRecovery = profile === 'recovery', isLegacy = profile === 'legacy';
    const upgraded = isRecovery || isLegacy;
    const scopes = isRecovery ? ['j2-a', 'j2-b'] : [isLegacy ? 'j2-b' : 'j2-a'];
    return {
      version: upgraded ? 2 : 1, scope: profiles[profile][0], ...inputs.binding, sql: plan.manifest, sqlBundle: plan.sha256, outbox: config.outbox,
      localAuthBridges: Object.fromEntries(scopes.map(scope => [scope, sha256(localBridge(inputs.sql.entries, scope))])),
      storage: stock.binding, execution: pins,
      limits: isRecovery ? { source: profileLimits('recovery-source'), restore: profileLimits('recovery-restore') } : profileLimits(profile),
      directory: upgraded ? directoryBinding : undefined, disks: upgraded ? { startupGiB: isRecovery ? 9 : 8, operatingGiB: 6 } : undefined, recoveryTools: isRecovery ? recoveryTools : undefined,
      allowed: { clusters: isRecovery ? 2 : 1, databaseRenames: isRecovery ? 6 : 3, objectBytes: 0,
        authAccounts: upgraded ? 2 : 0, grants: 0, businessRpc: 0,
        legacySiteFixtures: upgraded ? 2 : 0, legacyFileFixtures: upgraded ? 2 : 0,
        backups: isRecovery ? 1 : 0, restores: isRecovery ? 1 : 0 },
      workerUsage: 'artifact-bound; database and stock Storage schema only', automaticRetries: 0, cloudUSD: 0,
    };
  }
  const binding = bindingFor(profile);
  const bindingSHA = sha256(JSON.stringify(binding));
  if (!approval) {
    process.stdout.write(JSON.stringify({ binding, bindingSHA, outcome: 'OFFLINE_INPUTS_ONLY' }, null, 2) + '\n');
    return;
  }
  verifyApproval(approval, { scope, bindingSHA, authorization: 'APPROVED_TO_START_ONE_LOCAL_REAL_J2_' + batch }, runPattern,
    recovery ? ['priorBRun', 'priorBReceiptSHA'] : []);
  if (recovery) {
    assert.match(approval.priorBRun, profiles.legacy[2], 'J2_B_REQUIRED');
    assert.match(approval.priorBReceiptSHA, /^[a-f0-9]{64}$/, 'J2_B_REQUIRED');
    const bReceipt = privateJson(join(root, approval.priorBRun + '.json'), root, approval.priorBReceiptSHA);
    assert.ok(bReceipt.run === approval.priorBRun && bReceipt.scope === profiles.legacy[0]
      && bReceipt.bindingSHA === sha256(JSON.stringify(bindingFor('legacy'))) && bReceipt.close?.verified === true
      && bReceipt.outcome === 'B_LEGACY_FORWARD_PASS_CLEANED', 'J2_B_REQUIRED');
    const final = bReceipt.directoryProofs?.['upgrade-' + String(stages.length - 1).padStart(2, '0') + '-snapshot'];
    assert.ok(final, 'J2_B_DIRECTORY_REQUIRED');
    const finalEvidence = privateJson(final.file, join(root, approval.priorBRun + '-directory-batch'), final.sha256);
    assert.equal(finalEvidence.sha256, policy.phases.at(-1).after, 'J2_B_DIRECTORY_REQUIRED');
  }
  const evidence = label => ({
    sql: observerBytes.toString('utf8'), stages, policy: policy.phases, proofs: {},
    record: evidenceWriter(join(root, approval.run + '-directory-' + label)),
  });
  const lock = join(root, 'directory-execution-lock');
  const upgraded = legacy || recovery;
  if (upgraded) mkdirSync(lock, { mode: 0o700 });
  let verifiedClose = true;
  let interrupted = false;
  const interrupt = () => { interrupted = true; };
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  try {
    const persist = createReceipt(root, approval, args.approvalSHA);
    if (recovery) {
      verifiedClose = false;
      const result = await recoveryModule.runFoundationRecovery({ run: approval.run, plan, inputs, stock, tools: recoveryTools,
        persist, interrupted: () => interrupted, evidence });
      persist(result);
      verifiedClose = Object.keys(result.close).length > 0 && Object.values(result.close).every(row => row.verified);
      if (result.outcome !== 'C1_FOUNDATION_RECOVERY_PASS') process.exitCode = 1;
      return;
    }
    const driver = nativeInstallDriver({ run: approval.run, inputs, stock, save: persist, legacy,
      directory: legacy ? evidence('batch') : undefined, interrupted: () => interrupted });
    const pass = legacy ? 'B_LEGACY_FORWARD_PASS_CLEANED' : 'A_EMPTY_CLOSED_PASS_CLEANED';
    let outcome = 'STOPPED';
    let failure;
    try {
      verifiedClose = false;
      driver.start();
      await applyInstallPlan(plan, driver, { legacy });
      assert.ok(!interrupted, 'J2_INTERRUPTED');
      outcome = pass;
    } catch (error) {
      failure = error.message.split('\n')[0].match(/^(?:J1_A|J2)_[A-Z_]+$/)?.[0] ?? 'J2_INSTALL_STOP';
      if (failure === 'J2_INSTALL_UNKNOWN' || failure === 'J2_RENAME_UNKNOWN') outcome = 'UNKNOWN';
    }
    const close = await driver.close(outcome === pass);
    verifiedClose = close.verified;
    if (!close.verified) outcome = 'CLEANUP_UNVERIFIED';
    else if (outcome === 'STOPPED') outcome = 'STOPPED_AND_ISOLATED';
    else if (outcome === 'UNKNOWN') outcome = 'UNKNOWN_AND_ISOLATED';
    persist({ outcome, close, failure });
    if (outcome !== pass) process.exitCode = 1;
  } finally {
    if (upgraded && verifiedClose) rmdirSync(lock);
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
}

main().catch(error => {
  process.stderr.write((/^(?:J1_A|J2|JOINT)_[A-Z_]+$/.test(error.message) ? error.message : 'J2_STOP') + '\n');
  process.exitCode = 1;
});
