import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from '../runtime.mjs';
const origin = 'http://127.0.0.1:43185';
for (const [label, overrides] of [
  ['production', { USERS_MODE: 'production' }],
  ['S11 only', { USERS_S12_MODE: 'off', USERS_S13_MODE: 'off' }],
  ['missing dependency', { USERS_S10_MODE: 'off' }],
]) {
  test('agent and operations closed in ' + label, async (t) => {
    let calls = 0;
    const worker = runtime({
      bindings: {
        USERS_MODE: 'isolated',
        USERS_APP_ORIGIN: origin,
        USERS_PROJECT_REF: 'isolated-users',
        USERS_SUPABASE_URL: 'https://users.auth.example.invalid',
        ...Object.fromEntries(
          [8, 9, 10, 11, 12, 13].map((n) => [
            'USERS_S' + n + '_MODE',
            'synthetic-only',
          ]),
        ),
        ...overrides,
      },
      serviceBindings: {
        USERS_S8_RPC() {
          calls++;
          throw Error('denied');
        },
      },
      outboundService() {
        calls++;
        throw Error('denied');
      },
    });
    t.after(() => worker.dispose());
    for (const path of ['/dashboard/platform', '/dashboard/agent']) {
      const r = await worker.dispatchFetch(origin + path, {
        redirect: 'manual',
      });
      assert.equal(r.status, 404);
      assert.match(r.headers.get('cache-control'), /no-store/);
      assert.equal(await r.text(), '');
    }
    assert.equal(calls, 0);
  });
}
