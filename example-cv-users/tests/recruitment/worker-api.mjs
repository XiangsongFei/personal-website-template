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

test('partial Worker rollout blocks contact-linked reports, holds and receipts from inactive dependencies', async (t) => {
  const f = await setup(t, '8,13');
  await f.open();
  const { visit } = await f.session('partial');
  const apply = async (cmd, expected) => {
    const r = await visit('/api/recruitment', cmd);
    const data = await r.json();
    assert.equal(r.status, expected, cmd.op + ' status ' + r.status);
    if (expected === 404) assert.deepEqual(data, { unavailable: true });
    return data;
  };
  const id = crypto.randomUUID(),
    request = crypto.randomUUID();
  await apply({ op: 'report', subject: 'contact', id, request }, 404);
  for (const op of ['holdSender', 'holdOrg'])
    await apply(
      { op, reason: 'consent', revision: 2, human: true, id, request },
      404,
    );
  await apply({ op: 'report', subject: 'consent', request }, 200);
  assert.equal(
    (await apply({ op: 'receipt', request }, 200)).operation,
    'report',
  );
  const account = await f.login('partial', false);
  const excluded = crypto.randomUUID();
  await f.sql(`INSERT INTO cv_recruit.receipts(actor,request,stage,action,fingerprint,result)
     VALUES('${account.id}','${excluded}',10,'preferences',sha256('it'::bytea),'{}')`);
  await apply({ op: 'receipt', request: excluded }, 404);
});

test('dashboard combines its badge with live stage checks only for an enabled inbox', async (t) => {
  const f = await setup(t);
  const { visit } = await f.session('nav');
  await f.open();
  const load = async () => {
    const response = await visit('/api/recruitment', { op: 'modules' });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /no-store/);
    return response.json();
  };
  assert.equal((await load()).unread, 0);
  await f.sql(
    'UPDATE cv_recruit.rollout SET enabled=false,everyone=false WHERE stage=10',
  );
  const unavailable = await load();
  assert.equal('unread' in unavailable, false);
  assert.equal(unavailable.stages.includes(10), false);
  const forged = await visit('/api/recruitment', {
    op: 'modules',
    badge: true,
  });
  assert.equal(forged.status, 400);
});
