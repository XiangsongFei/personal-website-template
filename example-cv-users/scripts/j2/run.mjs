import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { app, inspect, privateRoot, sha256 } from '../j1-a/inputs.mjs';
import { localBridge } from '../j1-a/sql.mjs';
import { candidateArgs, candidatePins, loadPinned, privateJson, createReceipt, verifyApproval } from '../shared/joint-local-candidate.mjs';

const scope = 'J2-A-EMPTY-JOINT-CLOSED';
const root = join(app, '.runtime/s3-s4-joint/J2');
const executable = ['scripts/j2/install-plan.mjs', 'scripts/j2/stock-storage.mjs', 'scripts/j2/native.mjs'];

async function main() {
  const args = candidateArgs(process.argv.slice(2));
  const config = privateJson(args.configuration, root);
  assert.equal(dirname(config.text), privateRoot, 'J2_TEXT_BINDING');
  assert.equal(dirname(config.outbox), root, 'J2_OUTBOX_BINDING');
  const approval = args.approval ? privateJson(args.approval, root, args.approvalSHA) : null;
  const inputs = inspect(config);
  const pins = candidatePins(['scripts/j2', 'scripts/j1-a', 'scripts/shared/joint-local-candidate.mjs']);
  const [{ loadInstallPlan, applyInstallPlan }, { stockStorageInputs }, { nativeInstallDriver, limits }] =
    await loadPinned(pins, executable);
  const plan = loadInstallPlan(config);
  const stock = stockStorageInputs(config.storageSource);
  const binding = {
    version: 1, scope, ...inputs.binding, sql: plan.manifest, sqlBundle: plan.sha256, outbox: config.outbox,
    localAuthBridge: sha256(localBridge(inputs.sql.entries, 'j2-a')), storage: stock.binding, execution: pins, limits,
    allowed: { cluster: 1, databaseRenames: 3, objectBytes: 0, authAccounts: 0, grants: 0, businessRpc: 0 },
    workerUsage: 'artifact-bound; database and stock Storage schema only', automaticRetries: 0, cloudUSD: 0,
  };
  const bindingSHA = sha256(JSON.stringify(binding));
  if (!approval) {
    process.stdout.write(JSON.stringify({ binding, bindingSHA, outcome: 'OFFLINE_INPUTS_ONLY' }, null, 2) + '\n');
    return;
  }
  verifyApproval(approval, { scope, bindingSHA, authorization: 'APPROVED_TO_START_ONE_LOCAL_REAL_J2_A' },
    /^j2-a-[0-9a-f]{16}$/);
  const persist = createReceipt(root, approval, args.approvalSHA);
  let interrupted = false;
  const interrupt = () => { interrupted = true; };
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  try {
    const driver = nativeInstallDriver({ run: approval.run, inputs, stock, save: persist, interrupted: () => interrupted });
    let outcome = 'STOPPED';
    let failure;
    try {
      driver.start();
      await applyInstallPlan(plan, driver);
      assert.ok(!interrupted, 'J2_INTERRUPTED');
      outcome = 'A_EMPTY_CLOSED_PASS_CLEANED';
    } catch (error) {
      failure = /^(?:J1_A|J2)_[A-Z_]+$/.test(error.message) ? error.message : 'J2_INSTALL_STOP';
      if (failure === 'J2_INSTALL_UNKNOWN') outcome = 'UNKNOWN';
    }
    const close = await driver.close(outcome === 'A_EMPTY_CLOSED_PASS_CLEANED');
    if (!close.verified) outcome = 'CLEANUP_UNVERIFIED';
    else if (outcome === 'STOPPED') outcome = 'STOPPED_AND_ISOLATED';
    else if (outcome === 'UNKNOWN') outcome = 'UNKNOWN_AND_ISOLATED';
    persist({ outcome, close, failure });
    if (outcome !== 'A_EMPTY_CLOSED_PASS_CLEANED') process.exitCode = 1;
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
}

main().catch(error => {
  process.stderr.write((/^(?:J1_A|J2|JOINT)_[A-Z_]+$/.test(error.message) ? error.message : 'J2_STOP') + '\n');
  process.exitCode = 1;
});
