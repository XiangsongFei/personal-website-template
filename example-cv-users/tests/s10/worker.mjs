import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from '../runtime.mjs';
import { jointApp } from '../../scripts/s10/app.mjs';
test('no production, absent or mixed capability can reach the notification route', async (t) => {
  for (const mode of ['production', 'disabled', 'isolated']) {
    const origin = 'http://127.0.0.1:40187';
    const w = runtime({
      bindings: {
        USERS_APP_ORIGIN: origin,
        USERS_MODE: mode,
        USERS_PROJECT_REF: 'isolated-users',
        USERS_SUPABASE_URL: 'https://users.auth.example.invalid',
        USERS_S9_MODE: 'synthetic-only',
        USERS_S10_MODE: 'synthetic-only',
      },
    });
    t.after(() => w.dispose());
    const r = await w.dispatchFetch(origin + '/dashboard/notifications', {
      redirect: 'manual',
    });
    assert.equal(r.status, 404);
    assert.match(r.headers.get('cache-control'), /no-store/);
  }
});
test('joint inbox requires an authenticated session, origin and workspace header', async (t) => {
  const service = await jointApp(40188);
  t.after(() => service.close());
  const path = service.origin + '/dashboard/notifications';
  const r = await fetch(path, { redirect: 'manual' });
  assert.equal(r.status, 303);
  assert.equal(new URL(r.headers.get('location'), path).pathname, '/login');
  const body = JSON.stringify({
    action: 'notifications',
    payload: { action: 'mail', page: 0 },
  });
  for (const [extra, status] of [
    [{}, 403],
    [{ 'X-Workspace-Draft-Scope': 'stale' }, 401],
  ]) {
    const reply = await fetch(service.origin + '/api/talent', {
      method: 'POST',
      headers: {
        Origin: service.origin,
        'Content-Type': 'application/json',
        ...extra,
      },
      body,
    });
    assert.equal(reply.status, status);
    assert.deepEqual(await reply.json(), { error: 'unavailable' });
  }
});
