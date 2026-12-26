import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from '../runtime.mjs';
const origin = 'http://127.0.0.1:41188';
for (const [name, opts] of [
  ['production', { USERS_MODE: 'production' }],
  ['S10 only', { USERS_S11_MODE: 'off' }],
  ['incomplete chain', { USERS_S10_MODE: 'off' }],
  ['wrong project', { USERS_PROJECT_REF: 'invalid' }],
]) {
  test('S11 route unavailable: ' + name, async (t) => {
    let calls = 0;
    const worker = runtime({
      bindings: {
        USERS_APP_ORIGIN: origin,
        USERS_MODE: 'isolated',
        USERS_PROJECT_REF: 'isolated-users',
        USERS_SUPABASE_URL: 'https://users.auth.example.invalid',
        USERS_S8_MODE: 'synthetic-only',
        USERS_S9_MODE: 'synthetic-only',
        USERS_S10_MODE: 'synthetic-only',
        USERS_S11_MODE: 'synthetic-only',
        ...opts,
      },
      serviceBindings: {
        USERS_S8_RPC() {
          calls++;
          throw Error('closed');
        },
      },
      outboundService() {
        calls++;
        throw Error('external');
      },
    });
    t.after(() => worker.dispose());
    const r = await worker.dispatchFetch(origin + '/dashboard/matching', {
      redirect: 'manual',
    });
    assert.equal(r.status, 404);
    assert.match(r.headers.get('cache-control'), /no-store/);
    assert.equal(await r.text(), '');
    assert.equal(calls, 0);
  });
}
