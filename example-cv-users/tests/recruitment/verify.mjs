import { stack } from './stack.mjs';
import { enrolled, envelope } from './native.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
test('auth and signed workspace across native REST, live session invalidation', async (t) => {
  const svc = await stack(t);
  const u = await enrolled(svc, 'x');
  const send = async () =>
    svc.wire(
      '/rpc/ecv_account_text_v1',
      'POST',
      await envelope(svc, u, 'get_my_site'),
      u.token,
    );
  assert.equal((await send()).status, 200);
  assert.equal((await svc.wire('/logout', 'POST', null, u.token)).status, 204);
  const r = await svc.wire('/user', 'GET', null, u.token);
  console.log('post logout', r.status, r.body?.error_code);
  assert.equal(await svc.sql('SELECT count(*) FROM auth.sessions'), '0');
  const denied = await send();
  assert.equal(denied.status, 403);
  assert.equal(denied.body.code, '42501');
});
