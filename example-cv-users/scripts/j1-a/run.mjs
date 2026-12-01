import assert from 'node:assert/strict';
import { lstatSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, join } from 'node:path';
import { app, checkedFile, inspect, privateRoot, sha256 } from './inputs.mjs';
import { createMeter, flows, limits, totalHttp } from './plan.mjs';
import { catalog, localBridge, openReadTransport, closeTransport, authAcl, bootstrap } from './sql.mjs';

const mode = process.argv[2];
const configuration = process.argv[3];
const approval = process.argv[4];
const approvalSHA = process.argv[5];
process.chdir(app);

function privateJson(path, digest) {
  assert.equal(dirname(path), privateRoot, 'J1_A_PRIVATE_INPUT_SCOPE');
  assert.equal(realpathSync(privateRoot), privateRoot, 'J1_A_PRIVATE_ROOT');
  const file = lstatSync(path);
  assert.ok(file.isFile() && file.uid === process.getuid() && !(file.mode & 0o077), 'J1_A_PRIVATE_INPUT_MODE');
  return JSON.parse(checkedFile(path, digest));
}

function runBinding(inputs) {
  return {
    schema: 1, scope: 'J1-A-EMPTY-CLOSED',
    ...inputs.binding,
    localSql: {
      bootstrap: sha256(bootstrap), authAcl: sha256(authAcl),
      bridge: sha256(localBridge(inputs.sql.entries)),
      readTransport: sha256(openReadTransport), closeTransport: sha256(closeTransport),
      catalogBefore: sha256(catalog(false)), catalogDuring: sha256(catalog(true)),
    },
    limits, totalHttp, flows,
    windows: { operationSeconds: 900, independentCloseSeconds: 600 },
    normalRuns: 1, automaticRetries: 0, cloudUSD: 0,
    prohibited: ['site-create', 'text-save', 'grant', 'qualify', 'storage', 'ai', 'production', 'hosted'],
  };
}

async function executionModules(pins) {
  // Validate the bytes returned to Node's ESM loader, so an edit between
  // approval verification and import cannot substitute executable source.
  const loaded = new Set();
  const hooks = registerHooks({
    load(url, context, nextLoad) {
      const module = nextLoad(url, context);
      if (Object.hasOwn(pins, url)) {
        assert.ok(module.source && sha256(Buffer.from(module.source)) === pins[url], 'J1_A_MODULE_DIGEST');
        loaded.add(url);
      }
      return module;
    },
  });
  try {
    const native = await import('./native.mjs');
    const workflow = await import('./workflow.mjs');
    const worker = await import('../../tests/runtime.mjs');
    for (const path of ['./native.mjs', './target.mjs', './workflow.mjs', '../../tests/runtime.mjs'])
      assert.ok(loaded.has(new URL(path, import.meta.url).href), 'J1_A_MODULE_NOT_VERIFIED');
    return { ...native, ...workflow, runtime: worker.runtime };
  } finally {
    hooks.deregister();
  }
}

async function main() {
  assert.ok((mode === '--inspect' && process.argv.length === 4)
    || (mode === '--execute' && process.argv.length === 6 && /^[a-f0-9]{64}$/.test(approvalSHA)), 'J1_A_USAGE');
  const config = privateJson(configuration);
  assert.equal(dirname(config.text), privateRoot, 'J1_A_TEXT_PRIVATE_BINDING');
  const authorization = mode === '--execute' ? privateJson(approval, approvalSHA) : null;
  const inputs = inspect(config);
  const binding = runBinding(inputs);
  const bindingSHA = sha256(JSON.stringify(binding));
  if (!authorization) {
    process.stdout.write(JSON.stringify({ binding, bindingSHA, outcome: 'OFFLINE_INPUTS_ONLY' }, null, 2) + '\n');
    return;
  }
  assert.deepEqual(Object.keys(authorization).sort(), ['authorization','bindingSHA','expiresAt','run','scope']);
  assert.equal(authorization.authorization, 'APPROVED_TO_START_ONE_LOCAL_REAL_J1_A');
  assert.equal(authorization.scope, binding.scope);
  assert.equal(authorization.bindingSHA, bindingSHA);
  assert.match(authorization.run, /^j1-a-[0-9a-f]{16}$/);
  const expiry = Date.parse(authorization.expiresAt);
  assert.ok(Number.isFinite(expiry) && expiry > Date.now() && expiry <= Date.now() + 3_600_000, 'J1_A_APPROVAL_WINDOW');

  const { nativeIo, syntheticPeople, executeScope, runtime } = await executionModules(inputs.executionModules);
  const path = join(privateRoot, authorization.run + '.json');
  const receipt = { mode: 'LOCAL_REAL', scope: binding.scope, run: authorization.run, bindingSHA, approvalSHA,
    controllerPid: process.pid, startedAt: new Date().toISOString(), outcome: 'IN_PROGRESS', cases: [] };
  const persist = () => {
    const next = path + '.next';
    writeFileSync(next, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(next, path);
  };
  writeFileSync(path, JSON.stringify(receipt) + '\n', { flag: 'wx', mode: 0o600 });
  const meter = createMeter();
  const people = syntheticPeople(authorization.run);
  let interrupted = false;
  const interrupt = () => { interrupted = true; };
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  try {
    const io = nativeIo({ run: authorization.run, inputs, meter, people, makeWorker: runtime, receipt, persist, interrupted: () => interrupted });
    const result = await executeScope(io, meter, people, (id, http, code) => receipt.cases.push({ id, http, code }));
    Object.assign(receipt, result, { counts: meter.snapshot() });
    receipt.outcome = !result.closure ? 'CLEANUP_UNVERIFIED' : result.probesPassed && !interrupted
      ? 'A_CLOSED_REAL_PASS_CLEANED' : 'STOPPED_AND_CLEANED';
    if (receipt.outcome !== 'A_CLOSED_REAL_PASS_CLEANED') process.exitCode = 1;
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
    persist();
  }
}
main().catch(error => {
  process.stderr.write((/^J1_A_[A-Z_]+$/.test(error?.message) ? error.message : 'J1_A_STOP') + '\n');
  process.exitCode = 1;
});
