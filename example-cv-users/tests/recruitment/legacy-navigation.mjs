import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { runtime } from '../runtime.mjs';
import { env } from '../fixtures/product-text.mjs';
import { managedMode } from '../../lib/site/managed-product.ts';
for (const publish of [undefined, 'confirmed-v1', 'self-publish-v1']) {
  test(
    'unchanged S5 without mixed bindings retains its pre-login route for ' +
      (publish ?? 'workspace'),
    async (t) => {
      const mf = runtime({
        bindings: {
          ...env,
          USERS_S5_SITE_MODE: 'workspace-v1',
          ...(publish ? { USERS_S5_PUBLISH_MODE: publish } : {}),
          USERS_PRODUCT_TEXT_MODE: managedMode,
          USERS_PRODUCT_RPC_SECRET: randomBytes(32).toString('hex'),
        },
      });
      t.after(() => mf.dispose());
      for (const method of ['GET', 'HEAD']) {
        const res = await mf.dispatchFetch(
          env.USERS_APP_ORIGIN + '/dashboard/shares',
          { method, redirect: 'manual' },
        );
        assert.equal(res.status, 303);
        assert.equal(
          new URL(res.headers.get('location'), env.USERS_APP_ORIGIN).pathname,
          '/login',
        );
        await res.arrayBuffer();
      }
    },
  );
}
