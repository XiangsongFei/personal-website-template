import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { inspect, privateRoot, sha256 } from '../j1-a/inputs.mjs';
import { localBridge } from '../j1-a/sql.mjs';
import { candidateArgs, candidatePins, loadPinned, privateJson, createReceipt, verifyApproval } from '../shared/joint-local-candidate.mjs';

const scope = 'J1-B-IDENTITY-SITE-GRANT';
const executable = ['scripts/j1-b/program.mjs', 'scripts/j1-b/native.mjs'];
const validateKeys = value => {
  assert.deepEqual(Object.keys(value).sort(), ['alice', 'aliceConflict', 'bob']);
  assert.ok(Object.values(value).every(key => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(key)) &&
    new Set(Object.values(value)).size === 3, 'J1_B_RESERVED_KEYS');
};

async function main() {
  const args = candidateArgs(process.argv.slice(2));
  const config = privateJson(args.configuration, privateRoot);
  assert.equal(dirname(config.text), privateRoot, 'J1_B_TEXT_BINDING');
  const approval = args.approval ? privateJson(args.approval, privateRoot, args.approvalSHA) : null;
  const inputs = inspect(config);
  const pins = candidatePins(['scripts/j1-b', 'scripts/j1-a', 'lib/business', 'scripts/shared/joint-local-candidate.mjs']);
  const [{ runProgram, limits }, { nativeDriver }] = await loadPinned(pins, executable);
  const binding = { version: 1, scope, ...inputs.binding, sql: inputs.binding.sql.slice(0, 7),
    localAuthBridge: sha256(localBridge(inputs.sql.entries, 'j1-b')), execution: pins, limits,
    windows: { normalSeconds: 900, closeSeconds: 600 },
    allowed: { accounts: 2, sessions: 4, sites: 2, openLocalBusinessGate: 1, grantIssues: 4, grantRevocations: 1 },
    workerUsage: 'artifact-bound; native foundation RPC/Auth only', automaticRetries: 0, cloudUSD: 0 };
  const bindingSHA = sha256(JSON.stringify(binding));
  if (!approval) {
    const keys = { alice: randomUUID(), bob: randomUUID(), aliceConflict: randomUUID() };
    process.stdout.write(JSON.stringify({ binding, bindingSHA, proposedOriginalKeys: keys, outcome: 'OFFLINE_INPUTS_ONLY' }, null, 2) + '\n');
    return;
  }
  verifyApproval(approval, { scope, bindingSHA, authorization: 'APPROVED_TO_START_ONE_LOCAL_REAL_J1_B' },
    /^j1-b-[0-9a-f]{16}$/, ['keys']);
  validateKeys(approval.keys);
  const persist = createReceipt(privateRoot, approval, args.approvalSHA);
  let interrupted = false;
  const interrupt = () => { interrupted = true; };
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  try {
    const settlements = [];
    const io = nativeDriver({ run: approval.run, inputs, interrupted: () => interrupted,
      persistTarget: target => persist({ target }),
      persistReconciliation: entry => { settlements.push(entry); persist({ settlements }); } });
    const result = await runProgram(io, approval.keys, undefined, persist);
    const outcome = result.success && !interrupted ? 'B_NATIVE_PASS_CLEANED'
      : Object.values(result.cleanup).every(Boolean) ? (result.failure?.status === 'UNKNOWN' ? 'UNKNOWN_CLEANED' : 'STOPPED_AND_CLEANED')
        : 'CLEANUP_UNVERIFIED';
    persist({ ...result, outcome });
    if (outcome !== 'B_NATIVE_PASS_CLEANED') process.exitCode = 1;
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
}

main().catch(error => {
  process.stderr.write((/^(?:J1_[AB]|JOINT)_[A-Z_]+$/.test(error.message) ? error.message : 'J1_B_STOP') + '\n');
  process.exitCode = 1;
});
