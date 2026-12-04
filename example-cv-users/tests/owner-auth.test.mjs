import assert from 'node:assert/strict';
import test from 'node:test';
import { TARGET } from '../lib/config.ts';
import { createOwnerAuth } from '../lib/business/owner-auth.node.mjs';
import { boundAccountContext } from '../lib/business/identity.mjs';
import { realAuthority, TEST_KEY, TEST_PASSWORD } from './auth-fixture.mjs';

const origin = `https://${TARGET}.supabase.co`;
const issuer = origin + '/auth/v1';

async function accountToken(fixture) {
  const reply = await fixture.fetch(issuer + '/token?grant_type=password', {
    method: 'POST',
    headers: { apikey: TEST_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'user-a@example.invalid', password: TEST_PASSWORD }),
  });
  assert.equal(reply.status, 200);
  return (await reply.json()).access_token;
}

test('Owner Auth checks the signed claims and current account with the original bearer on the fixed project', async () => {
  const fixture = await realAuthority({ url: origin });
  const token = await accountToken(fixture);
  const paths = [];
  const { identity, auth } = createOwnerAuth({
    publishableKey: TEST_KEY,
    fetcher: async (request, options) => {
      const url = new URL(request.url);
      assert.equal(url.origin, origin);
      assert.equal(request.headers.get('apikey'), TEST_KEY);
      assert.equal(request.method, 'GET');
      assert.equal(options.redirect, 'error');
      assert.equal(request.headers.get('cookie'), null);
      if (url.pathname === '/auth/v1/user') assert.equal(request.headers.get('authorization'), 'Bearer ' + token);
      paths.push(url.pathname);
      return fixture.fetch(request, options);
    },
  });
  assert.deepEqual(Object.keys(auth), ['getClaims', 'getUser']);
  assert.deepEqual(paths, []);
  const handle = await identity.verifyAccount(token);
  const account = boundAccountContext(handle, identity, issuer);
  assert.equal(account.uid, fixture.ids.A);
  assert.deepEqual(paths, ['/auth/v1/.well-known/jwks.json', '/auth/v1/user']);

  fixture.controls.user = 'mixed';
  await assert.rejects(identity.verifyAccount(token), { code: 'IDENTITY_REQUIRED' });
  fixture.controls.user = 'limited';
  await assert.rejects(identity.verifyAccount(token), { code: 'IDENTITY_UNAVAILABLE' });
  fixture.controls.user = 'ok';
  fixture.expireSession(account.session_id);
  await assert.rejects(identity.verifyAccount(token), { code: 'IDENTITY_REQUIRED' });
  await assert.rejects(auth.getUser(undefined), { code: 'IDENTITY_REQUIRED' });
  assert.equal(paths.filter(path => path === '/auth/v1/user').length, 4);
});

test('Owner Auth refuses a privileged key, an issuer mismatch and a redirected Auth response', async () => {
  assert.throws(() => createOwnerAuth({ publishableKey: 'sb_secret_SYNTHETIC' }), { code: 'NOT_CONFIGURED' });
  const fixture = await realAuthority({ url: origin, issuer: 'https://different.example.invalid/auth/v1' });
  const token = await accountToken(fixture);
  const { identity } = createOwnerAuth({ publishableKey: TEST_KEY, fetcher: fixture.fetch });
  await assert.rejects(identity.verifyAccount(token), { code: 'IDENTITY_REQUIRED' });

  let requests = 0;
  const { auth } = createOwnerAuth({
    publishableKey: TEST_KEY,
    fetcher: async () => {
      requests++;
      return Response.redirect('https://different.example.invalid/redirect');
    },
  });
  await assert.rejects(auth.getUser(token), { code: 'IDENTITY_UNAVAILABLE' });
  assert.equal(requests, 1);
});
