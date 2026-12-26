import { runtime } from '../runtime.mjs';
import { randomBytes } from 'node:crypto';
import { env } from '../fixtures/product-text.mjs';
import { managedMode } from '../../lib/site/managed-product.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
for (const [label, patch] of [
  ['absent', {}],
  ['unsupported stage', { USERS_RECRUITMENT_STAGES: '8,14' }],
  [
    'mixed synthetic capability',
    { USERS_RECRUITMENT_STAGES: '8', USERS_S8_MODE: 'synthetic-only' },
  ],
  [
    'invalid signer',
    { USERS_RECRUITMENT_STAGES: '8', USERS_PRODUCT_RPC_SECRET: 'invalid' },
  ],
  [
    'unmatched project',
    { USERS_RECRUITMENT_STAGES: '8', USERS_PROJECT_REF: 'other' },
  ],
]) {
  test('real entry closed with ' + label, async (t) => {
    let calls = 0;
    const worker = runtime({
      bindings: {
        ...env,
        USERS_PRODUCT_TEXT_MODE: managedMode,
        USERS_PRODUCT_RPC_SECRET: randomBytes(32).toString('hex'),
        ...patch,
      },
      outboundService() {
        calls++;
        throw Error('unexpected outbound');
      },
    });
    t.after(() => worker.dispose());
    for (const path of [
      '/dashboard/recruitment',
      '/api/recruitment',
      '/api/recruitment/',
      '/dashboard/talent',
      '/dashboard/agent',
      '/dashboard/platform',
    ]) {
      const r = await worker.dispatchFetch(env.USERS_APP_ORIGIN + path, {
        method: path.startsWith('/api/') ? 'POST' : 'GET',
        redirect: 'manual',
      });
      assert.equal(r.status, 404, path);
      assert.match(r.headers.get('cache-control'), /no-store/);
      await r.arrayBuffer();
    }
    assert.equal(calls, 0);
  });
}
