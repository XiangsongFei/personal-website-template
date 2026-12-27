import { stack } from './stack.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
test('native session protocol reports a missing session after sign-out', async (t) => {
  const svc = await stack(t),
    u = await svc.login('native');
  assert.equal((await svc.wire('/user', 'GET', null, u.token)).body.id, u.id);
  assert.equal((await svc.wire('/logout', 'POST', null, u.token)).status, 204);
  const result = await svc.wire('/user', 'GET', null, u.token);
  assert.equal(result.status, 403);
  assert.equal(result.body.error_code, 'session_not_found');
  assert.equal(await svc.sql('SELECT count(*) FROM auth.sessions'), '0');
});
