import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from '../runtime.mjs';
import { TEST_ORIGIN } from '../auth-fixture.mjs';

test('compiled Worker without S8 capability refuses page, search and RPC', async (t) => {
  const worker = runtime();
  t.after(() => worker.dispose());
  for (const path of [
    '/dashboard/talent',
    '/dashboard/talent/search',
    '/api/talent',
  ]) {
    const r = await worker.dispatchFetch(TEST_ORIGIN + path, {
      method: path.startsWith('/api') ? 'POST' : 'GET',
      redirect: 'manual',
    });
    assert.equal(r.status, 404);
    assert.match(r.headers.get('cache-control'), /no-store/);
  }
});
