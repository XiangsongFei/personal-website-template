import { setup } from './worker.mjs';
import { facts } from './fixture.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
test('compiled production Worker + native auth + PostgREST: gate, account scope, command validation and current session', async (t) => {
  const f = await setup(t, '8,9');
  const { visit } = await f.session('worker-a');
  const b = await f.session('worker-b');
  async function call(cmd, status = 200, headers) {
    const r = await visit('/api/recruitment', cmd, 'POST', headers);
    assert.equal(r.status, status, cmd.op + ' status ' + r.status);
    assert.match(r.headers.get('cache-control'), /no-store/);
    return r.json();
  }
  await call({ op: 'self' }, 403);
  await f.open();
  assert.equal((await call({ op: 'self' })).state, 'not_joined');
  await call({ op: 'self' }, 403, { 'X-Workspace-Draft-Scope': b.scope });
  await call({ op: 'self' }, 403, { Origin: 'https://foreign.invalid' });
  await call({ op: 'inbox' }, 404);
  await call({ op: 'practice' }, 400);
  await call({ op: 'self', uid: crypto.randomUUID() }, 400);
  await call({
    op: 'saveDraft',
    request: crypto.randomUUID(),
    revision: 0,
    spec: facts,
  });
  assert.deepEqual((await call({ op: 'self' })).draft, facts);
  assert.equal(
    (await (await b.visit('/api/recruitment', { op: 'self' })).json()).draft,
    null,
  );
  const out = await visit('/api/account/logout', {});
  assert.ok([200, 303].includes(out.status), 'logout ' + out.status);
  await call({ op: 'self' }, 401);
});
