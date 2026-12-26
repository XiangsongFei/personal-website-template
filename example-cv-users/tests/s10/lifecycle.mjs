import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setup } from './fixture.mjs';
test('historical S9 grant, read state, decline retained without profile and restart', async (t) => {
  const { db, run, org, start, send, mail, edit, ref } = await setup(t, true);
  await run('B', 'intent', ref);
  await start();
  const first = await mail('A');
  assert.equal(first.unread, 1);
  const { id } = first.rows[0];
  await send('A', 'mark', { id });
  assert.equal((await mail('A')).unread, 0);
  await send('A', 'respond', { org, id, decision: 'DECLINED' });
  await edit('withdraw', 2);
  await db.restart();
  for (const row of [
    (await mail('B', org)).rows[0],
    (await run('B', 'activity', { org, page: 0 })).sent[0],
  ]) {
    assert.equal(row.state, 'DECLINED');
    assert.equal(row.name, undefined);
    assert.equal(row.talent_id, undefined);
    assert.ok(!JSON.stringify(row).includes('Synthetic'));
  }
  await assert.rejects(
    db.sql("select site_api.enterprise_v9('{}')", 's5_gateway'),
    { code: '42501' },
  );
});
test('concurrent creation, lost reply replay, withdrawal and expiry', async (t) => {
  const { db, org, send, mail, ref } = await setup(t);
  const request = randomUUID();
  const issue = () => send('B', 'intent', { ...ref, request });
  const [a, b] = await Promise.all([issue(), issue()]);
  assert.deepEqual(a, b);
  assert.equal((await mail('A')).rows.length, 1);
  await assert.rejects(send('B', 'intent', { ...ref, revision: 1, request }), {
    code: 'PT409',
  });
  await assert.rejects(send('B', 'intent', ref), { code: 'S9001' });
  await send('B', 'withdraw', { org, id: a.id });
  assert.equal((await mail('A')).rows[0].state, 'WITHDRAWN');
  await assert.rejects(
    send('A', 'respond', { id: a.id, org, decision: 'ACCEPTED' }),
    { code: 'PT409' },
  );
  await assert.rejects(send('B', 'intent', ref), { code: 'S9002' });
  await db.sql("UPDATE hr.intents SET created=now()-interval '2 hours'");
  const next = await send('B', 'intent', ref);
  await db.sql("UPDATE hr.intents SET expires=now()-interval '1 hour'");
  await assert.rejects(
    send('A', 'respond', { id: next.id, org, decision: 'ACCEPTED' }),
    { code: 'PT409' },
  );
  assert.equal((await mail('A')).rows[0].state, 'EXPIRED');
  assert.equal((await mail('A')).unread, 0);
});
test('concurrent candidate reply versus sender withdrawal has one winner', async (t) => {
  const { org, send, mail, ref } = await setup(t);
  const { id } = await send('B', 'intent', ref);
  const result = await Promise.allSettled([
    send('A', 'respond', { id, org, decision: 'ACCEPTED' }),
    send('B', 'withdraw', { id, org }),
  ]);
  assert.equal(result.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(
    result.find((r) => r.status === 'rejected').reason.code,
    'PT409',
  );
  assert.equal(
    (await mail('A')).rows[0].state,
    (await mail('B', org)).rows[0].state,
  );
});
