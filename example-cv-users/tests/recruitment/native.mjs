import { managedSigner } from '../../lib/site/managed-product.ts';
import { TARGET } from '../../lib/config.ts';
import assert from 'node:assert/strict';
import { decodeJwt } from 'jose';
export async function envelope(service, user, op, args = {}) {
  const { sub, session_id, iat, iss } = decodeJwt(user.token);
  assert.equal(iss, 'https://' + TARGET + '.supabase.co/auth/v1');
  const payload = JSON.stringify({
    v: 1,
    project: TARGET,
    uid: sub,
    sid: session_id,
    iat,
    at: Math.floor(Date.now() / 1000),
    nonce: crypto.randomUUID(),
    op,
    args,
  });
  return { payload, proof: await managedSigner(service.secret)(payload) };
}
export async function enrolled(service, tag) {
  const user = await service.login(tag);
  const signed = await envelope(service, user, 'prepare_private_workspace');
  const response = await service.wire(
    '/rpc/ecv_account_text_v1',
    'POST',
    signed,
    user.token,
  );
  assert.equal(
    response.status,
    200,
    'workspace admission ' + response.status + ' ' + response.body?.code,
  );
  assert.match(response.body.siteId, /^[a-f0-9-]{36}$/);
  return { ...user, site: response.body.siteId };
}
