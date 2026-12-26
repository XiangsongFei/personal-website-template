import assert from 'node:assert/strict';
import test from 'node:test';
import { TEST_PASSWORD } from './auth-fixture.mjs';
import { setup, request, EMAIL, names } from './helpers.mjs';

for (const status of [400, 408, 429, 503]) {
  test(
    'opaque authentication failure at ' +
      status +
      ' cannot create a session or expose a provider body',
    async (t) => {
      let calls = 0;
      const ctx = await setup({
        runtime: {
          outboundService(req) {
            assert.equal(new URL(req.url).pathname, '/auth/v1/token');
            calls++;
            return new Response('<html>SYNTHETIC_OPAQUE_BODY</html>', {
              status,
            });
          },
        },
      });
      t.after(() => ctx.mf.dispose());
      const result = await request(ctx, 'login', {
        email: EMAIL,
        password: TEST_PASSWORD,
      });
      assert.equal(calls, 1);
      assert.ok(result.status >= 400, 'No successful login');
      assert.equal(result.status, status === 429 ? 429 : 503);
      assert.doesNotMatch(
        JSON.stringify(result.body),
        /SYNTHETIC_OPAQUE_BODY|<html>|SyntaxError/,
      );
      assert.equal(
        [...ctx.jar.keys()].some((n) => n.startsWith(names.account)),
        false,
      );
    },
  );
}
