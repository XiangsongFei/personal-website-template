import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from '../runtime.mjs';
const origin = 'http://127.0.0.1:39184';
const base = {
  USERS_MODE: 'isolated',
  USERS_PROJECT_REF: 'isolated-users',
  USERS_APP_ORIGIN: origin,
  USERS_SUPABASE_URL: 'https://users.auth.example.invalid',
  USERS_S8_MODE: 'synthetic-only',
  USERS_S9_MODE: 'synthetic-only',
};
for (const [name, overrides, status] of [
  ['production', { USERS_MODE: 'production' }, 404],
  ['wrong project', { USERS_PROJECT_REF: 'wrong' }, 404],
  [
    'nonlocal origin',
    { USERS_APP_ORIGIN: 'https://workspace.example.invalid' },
    404,
  ],
  ['mixed product', { USERS_PRODUCT_TEXT_MODE: 'signed-v1' }, 404],
  ['unqualified managed', { USERS_S5_MANAGED_MODE: 'unexpected' }, 503],
]) {
  test('no talent exposure under ' + name, async (t) => {
    let calls = 0;
    const bindings = { ...base, ...overrides };
    const worker = runtime({
      bindings,
      serviceBindings: {
        USERS_S8_RPC() {
          calls++;
          throw Error('denied');
        },
      },
      outboundService() {
        calls++;
        throw Error('no network');
      },
    });
    t.after(() => worker.dispose());
    for (const path of [
      '/dashboard/enterprise',
      '/dashboard/talent',
      '/dashboard/talent/search',
      '/api/talent',
    ]) {
      const response = await worker.dispatchFetch(
        bindings.USERS_APP_ORIGIN + path,
        { method: path === '/api/talent' ? 'POST' : 'GET', redirect: 'manual' },
      );
      assert.equal(response.status, status);
      assert.match(response.headers.get('cache-control'), /no-store/);
      assert.ok(
        ['', '{"error":"unavailable"}'].includes(await response.text()),
      );
    }
    assert.equal(calls, 0);
  });
}
