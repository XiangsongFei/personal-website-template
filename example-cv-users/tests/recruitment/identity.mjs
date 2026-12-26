import { createIdentityAdapter } from '../../lib/business/identity.mjs';
import { decodeJwt } from 'jose';
import { TARGET } from '../../lib/config.ts';
import { stack } from './stack.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
test('real local password, authenticated user, revoked login and isolated REST', async (t) => {
  const { wire, login } = await stack(t);
  const a = await login('a');
  assert.equal((await wire('/user', 'GET', null, a.token)).body.id, a.id);
  assert.equal((await wire('/logout', 'POST', null, a.token)).status, 204);
  // GoTrue 2.198 returns 403 session_not_found, the product maps that to 401.
  const account = createIdentityAdapter({
    issuer: 'https://' + TARGET + '.supabase.co/auth/v1',
    auth: {
      getClaims: async (token) => ({ data: { claims: decodeJwt(token) } }),
      getUser: async (token) => {
        const r = await wire('/user', 'GET', null, token);
        return r.status === 200
          ? { data: { user: r.body } }
          : { error: r.body };
      },
    },
  });
  await assert.rejects(account.verifyAccount(a.token), { status: 401 });
});
