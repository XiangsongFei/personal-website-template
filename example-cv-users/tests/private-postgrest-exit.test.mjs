import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { observeApiLaunch, requireApiStop, startPrivatePostgrest } from '../scripts/shared/private-postgrest.node.mjs';

// Exercise the public handle and real child exits, with no database or TCP listener.
function fixture(t, mode, signal) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'ecv-stop-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const binary = join(root, 'child.mjs');
  writeFileSync(binary, `#!${process.execPath}
import { createServer } from 'node:http';
import { chmodSync } from 'node:fs';
const path = process.env.PGRST_SERVER_UNIX_SOCKET;
const mode = process.env.PGRST_DB_SCHEMAS;
if (process.argv[2] === '--dump-config') {
  const config = {
    'db-config':false, 'db-channel-enabled':false, 'db-anon-role':'', 'db-schemas':mode,
    'db-tx-end':'rollback', 'jwt-aud':'local', 'jwt-role-claim-key':'$$.role',
    'openapi-mode':'disabled', 'server-unix-socket':path, 'server-unix-socket-mode':'600',
  };
  for (const [key,value] of Object.entries(config)) console.log(key+' = '+JSON.stringify(value));
} else {
  process.on('SIGTERM', () => {
    if (mode === 'stalled') return;
    if (mode === 'signaled') process.kill(process.pid, 'SIGKILL');
    else process.exit(mode === 'error' ? 17 : 0);
  });
  const server = createServer((request, response) => {
    response.setHeader('Content-Type','application/json');
    response.end(JSON.stringify({connection_role:'pool',execution_role:'reader',
      target_fingerprint:(mode === 'wrong' ? 'b' : 'a').repeat(64)}));
  });
  server.listen(path, () => chmodSync(path, 0o600));
  setTimeout(() => process.exit(23), 10000).unref();
}
`, { mode: 0o700 });
  return {
    binary, socketPath: join(root, 'rpc', 'api.sock'), signal, databaseUri: 'postgresql://local.invalid/db',
    jwtSecret: 'synthetic-only', audience: 'local', schema: mode, identityRpc: 'identity', identityToken: 'a.b.c',
    connectionRole: 'pool', executionRole: 'reader', targetFingerprint: 'a'.repeat(64),
  };
}

for (const [mode, kind, code, signal] of [
  ['ordered', 'normal', 0, null],
  ['error', 'abnormal', 17, null],
  ['signaled', 'signal', null, 'SIGKILL'],
  ['stalled', 'timeout', null, 'SIGKILL'],
  ['expired', 'timeout', 0, null],
  ['fault', 'unknown', 0, null],
]) test('private API exit via public handle — ' + mode, async t => {
  const controller = new AbortController();
  const logs = [];
  t.mock.method(console, 'error', (...args) => logs.push(args));
  const handle = await observeApiLaunch(startPrivatePostgrest, fixture(t, mode, controller.signal));
  t.after(() => handle.close());
  if (mode === 'expired') controller.abort(new DOMException('expired', 'TimeoutError'));
  else if (mode === 'fault') controller.abort(Error('observer unavailable'));
  else controller.abort();
  const status = await handle.exited;
  assert.equal(await handle.close(), status);
  assert.equal(Object.isFrozen(status), true);
  assert.equal(status.kind, kind);
  assert.equal(status.childCode, code);
  assert.equal(status.childSignal, signal);
  assert.equal(status.code === 0, kind === 'normal');
  assert.equal(status.overrun, mode === 'stalled');
  assert.equal(logs.length, 1);
  assert.deepEqual(JSON.parse(logs[0][1]).local, status);
  const until = Date.now() + 5000;
  if (kind === 'normal') {
    requireApiStop(status, controller.signal, until);
    requireApiStop(status, controller.signal, null);
    assert.throws(() => requireApiStop({ ...status }, controller.signal, until), /STOP_UNKNOWN/);
    assert.throws(() => requireApiStop(status, controller.signal, Date.now()), /STOP_TIMEOUT/);
    assert.throws(() => requireApiStop(status, new AbortController().signal, until), /STOP_UNKNOWN/);
  } else assert.throws(() => requireApiStop(status, controller.signal, until), /PRIVATE_POSTGREST_STOP_/);
});

test('S3-style explicit close remains idempotent without a service abort', async t => {
  const handle = await startPrivatePostgrest(fixture(t, 'ordered'));
  const result = await handle.close();
  assert.equal(result.code, 0);
  assert.equal(result.signal, null);
  assert.equal(result, await handle.exited);
  assert.equal(result, await handle.close());
});

test('successful cleanup cannot convert a failed identity probe to readiness', async t => {
  const logs = [];
  t.mock.method(console, 'error', (...args) => logs.push(args));
  await assert.rejects(observeApiLaunch(startPrivatePostgrest, fixture(t, 'wrong')), /PRIVATE_POSTGREST_IDENTITY/);
  assert.equal(logs.length, 1);
  const receipt = JSON.parse(logs[0][1]);
  assert.equal(receipt.launchFailed, true);
  assert.equal(receipt.local.childCode, 0);
  assert.ok(!logs[0][1].includes('synthetic-only'));
});
