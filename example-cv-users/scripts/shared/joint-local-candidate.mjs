import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, checkedFile, safeEnv, sha256 } from '../j1-a/inputs.mjs';

export function privateJson(path, root, digest) {
  assert.ok(dirname(path) === root && realpathSync(root) === root, 'JOINT_PRIVATE_SCOPE');
  const info = lstatSync(path);
  assert.ok(info.isFile() && info.uid === process.getuid() && !(info.mode & 0o077), 'JOINT_PRIVATE_MODE');
  return JSON.parse(checkedFile(path, digest));
}

export function candidateArgs(argv) {
  const [mode, configuration, approval, approvalSHA] = argv;
  assert.ok((mode === '--inspect' && argv.length === 2) ||
    (mode === '--execute' && argv.length === 4 && /^[a-f0-9]{64}$/.test(approvalSHA)), 'JOINT_USAGE');
  return { configuration, approval, approvalSHA };
}

export function verifyApproval(approval, expected, runRegex, additional = []) {
  assert.deepEqual(Object.keys(approval).sort(), ['authorization', 'bindingSHA', 'expiresAt', 'run', 'scope', ...additional].sort());
  assert.equal(approval.authorization, expected.authorization);
  assert.equal(approval.scope, expected.scope);
  assert.equal(approval.bindingSHA, expected.bindingSHA);
  assert.match(approval.run, runRegex);
  const expires = Date.parse(approval.expiresAt);
  assert.ok(expires > Date.now() && expires <= Date.now() + 3_600_000, 'JOINT_APPROVAL_WINDOW');
}

export function createReceipt(root, approval, approvalSHA) {
  const path = join(root, approval.run + '.json');
  const initial = { scope: approval.scope, run: approval.run, bindingSHA: approval.bindingSHA, approvalSHA,
    controllerPid: process.pid, startedAt: new Date().toISOString(), outcome: 'IN_PROGRESS' };
  const write = value => JSON.stringify(value, null, 2) + '\n';
  writeFileSync(path, write(initial), { flag: 'wx', mode: 0o600 });
  const state = { ...initial };
  return change => {
    Object.assign(state, change);
    const next = path + '.next';
    writeFileSync(next, write(state), { flag: 'wx', mode: 0o600 });
    renameSync(next, path);
  };
}

export function candidatePins(paths) {
  const entries = execFileSync('/usr/bin/git', ['ls-files', '-z', '--', ...paths], { cwd: app, env: safeEnv, timeout: 5000 })
    .toString().split('\0').filter(Boolean).filter(path => path.endsWith('.mjs'));
  assert.ok(entries.length > 0);
  return Object.fromEntries(entries.map(path => [path, sha256(checkedFile(join(app, path)))]));
}

export async function loadPinned(pins, entries) {
  const expected = new Map(Object.entries(pins).map(([path, digest]) => [pathToFileURL(join(app, path)).href, digest]));
  const seen = new Set();
  const hooks = registerHooks({
    load(url, context, next) {
      const loadedModule = next(url, context);
      if (expected.has(url)) {
        assert.ok(loadedModule.source && sha256(Buffer.from(loadedModule.source)) === expected.get(url), 'JOINT_MODULE_DIGEST');
        seen.add(url);
      }
      return loadedModule;
    },
  });
  try {
    const modules = [];
    for (const entry of entries) {
      const url = pathToFileURL(join(app, entry)).href;
      modules.push(await import(url));
      assert.ok(seen.has(url), 'JOINT_MODULE_NOT_VERIFIED');
    }
    return modules;
  } finally { hooks.deregister(); }
}
