import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chmod, lstat, mkdtemp, rm, symlink } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBusinessBinding } from '../lib/business/binding.mjs';
import { ownerRpcPreflight } from '../lib/business/owner-ingress.node.mjs';
import { TEST_KEY } from './auth-fixture.mjs';

test('Owner receivers support the owner-only PostgREST socket only with the exact service identity and mode', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ecv-owner-socket-'));
  const socketPath = join(directory, 'rpc.sock');
  const server = createServer();
  t.after(async () => {
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  server.listen(socketPath);
  await once(server, 'listening');
  await chmod(socketPath, 0o600);

  const { uid, gid } = await lstat(directory);
  const peerPolicy = { uid, gid, access: 'owner-only' };
  const binding = createBusinessBinding({
    project: 'socket-fixture',
    authIssuer: 'https://auth.fixture.invalid/auth/v1',
    privateOrigin: 'https://api.fixture.invalid:9443',
    registrarHost: 'pg.fixture.invalid',
    socketPath: '/run/ecv-fixture/rpc.sock',
  });
  const options = { enabled: true, binding, peerPolicy, listenHost: '127.0.0.1', listenPort: 9443 };
  const fixturePaths = new Map([
    ['/run/ecv-fixture', directory], [binding.socketPath, socketPath],
  ]);
  const inspect = path => lstat(fixturePaths.get(path));
  const config = await ownerRpcPreflight(options, inspect);
  assert.deepEqual(config.peerPolicy, peerPolicy);
  assert.ok(Object.isFrozen(config.peerPolicy));
  const configured = await ownerRpcPreflight({ ...options, publishableKey: TEST_KEY }, inspect);
  assert.equal(typeof configured.identity.verifyAccount, 'function');
  assert.equal(typeof configured.auth.getClaims, 'function');
  await assert.rejects(ownerRpcPreflight({ ...options, peerPolicy: { uid, gid } }, inspect), { code: 'PRIVATE_SOCKET_UNSAFE' });
  await assert.rejects(ownerRpcPreflight({ ...options, peerPolicy: { ...peerPolicy, uid: uid + 1 } }, inspect), { code: 'NOT_CONFIGURED' });
  await assert.rejects(ownerRpcPreflight({ ...options, peerPolicy: { ...peerPolicy, gid: gid + 1 } }, inspect), { code: 'PRIVATE_SOCKET_UNSAFE' });
  await assert.rejects(ownerRpcPreflight({ ...options, peerPolicy: { ...peerPolicy, access: 'auto' } }, inspect), { code: 'NOT_CONFIGURED' });
  await assert.rejects(ownerRpcPreflight({ ...options, enabled: false }, inspect), { code: 'NOT_CONFIGURED' });

  const link = join(directory, 'link.sock');
  await symlink(socketPath, link);
  fixturePaths.set(binding.socketPath, link);
  await assert.rejects(ownerRpcPreflight(options, inspect), { code: 'PRIVATE_SOCKET_UNSAFE' });
  fixturePaths.set(binding.socketPath, socketPath);

  await chmod(directory, 0o770);
  await chmod(socketPath, 0o660);
  await assert.rejects(ownerRpcPreflight(options, inspect), { code: 'PRIVATE_SOCKET_UNSAFE' });
  await ownerRpcPreflight({ ...options, peerPolicy: { uid, gid } }, inspect);
});
