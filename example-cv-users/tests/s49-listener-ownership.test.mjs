import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './runtime.mjs';
import { realAuthority, TEST_KEY } from './auth-fixture.mjs';
import { createS49Budget } from '../scripts/s49/budget.mjs';
import { openS49UsersWorker } from '../scripts/s49/users-worker.mjs';

async function options(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'users-listener-'));
  t.after(() => rm(root, { recursive: true }));
  const auth = await realAuthority();
  return {
    root,
    auth: { publishableKey: TEST_KEY, fromWorker: (req) => auth.fetch(req) },
    budget: createS49Budget(),
    recordDispatched: () => assert.fail('no business request'),
    recordHttp: () => assert.fail('no client request'),
  };
}
function close(server) {
  return new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}
test('the local TLS port is already held while the runtime starts', async (t) => {
  let tested;
  const opts = await options(t);
  const listener = await openS49UsersWorker({
    ...opts,
    makeRuntime(config) {
      const port = Number(new URL(config.bindings.USERS_APP_ORIGIN).port);
      const competing = createServer().listen(port, '127.0.0.1');
      tested = once(competing, 'listening').then(
        async () => {
          await close(competing);
          return 'available';
        },
        (e) => e.code,
      );
      return runtime(config);
    },
  });
  try {
    assert.equal(await tested, 'EADDRINUSE');
  } finally {
    assert.equal(await listener.close(), true);
  }
});
test('an explicitly reserved port never falls back to a different port', async (t) => {
  const opts = await options(t);
  const occupied = createServer().listen(0, '127.0.0.1');
  await once(occupied, 'listening');
  try {
    await assert.rejects(
      openS49UsersWorker({ ...opts, listenPort: occupied.address().port }),
      { code: 'EADDRINUSE' },
    );
    assert.ok(occupied.listening);
  } finally {
    await close(occupied);
  }
});
test(
  'pre-ready requests are closed and a failed runtime releases its actual port',
  { timeout: 20000 },
  async (t) => {
    const opts = await options(t);
    const { get } = await import('node:https');
    const { readFile } = await import('node:fs/promises');
    const { localSocketClosed } =
      await import('../scripts/s49/native-services.mjs');
    let port,
      disposed = false;
    await assert.rejects(
      openS49UsersWorker({
        ...opts,
        makeRuntime(config) {
          port = Number(new URL(config.bindings.USERS_APP_ORIGIN).port);
          return {
            ready: (async () => {
              const ca = await readFile(join(opts.root, 'worker-local.pem'));
              const code = await new Promise((resolve, reject) => {
                const req = get(
                  {
                    host: '127.0.0.1',
                    port,
                    ca,
                    servername: 'localhost',
                    path: '/',
                    agent: false,
                  },
                  (r) => {
                    r.resume();
                    r.once('end', () => resolve(r.statusCode));
                  },
                );
                req.once('error', reject);
              });
              assert.equal(code, 503);
              throw new Error('deliberate startup interruption');
            })(),
            async dispose() {
              disposed = true;
            },
          };
        },
      }),
      /deliberate startup interruption/,
    );
    assert.equal(disposed, true);
    assert.ok(await localSocketClosed({ host: '127.0.0.1', port }));
  },
);
