import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './fixture.mjs';
import { randomUUID } from 'node:crypto';
test('plan changes require independent authority; stale quote and quota cannot leak across scopes', async (t) => {
  const { sendPlatform: s, db, org, run } = await setup(t);
  const cfg = {
    plan: 'pro',
    price: 40,
    slots: 2,
    allowance: 10,
    unitPoints: 3,
    revision: 1,
    human: true,
  };
  await assert.rejects(s('B', 'configure', cfg), { code: '42501' });
  await s('O', 'configure', cfg);
  await assert.rejects(s('O', 'configure', cfg), { code: 'PT409' });
  await assert.rejects(
    s('A', 'order', { plan: 'pro', planRevision: 1, human: true }),
    { code: 'PT409' },
  );
  const order = await s('A', 'order', {
    plan: 'pro',
    planRevision: 2,
    human: true,
  });
  await s('O', 'configure', { ...cfg, revision: 2, price: 44 });
  assert.equal((await s('A', 'summary')).orders[0].amount, 40);
  await s('A', 'pay', { id: order.id, human: true });
  const cmd = { request: randomUUID() };
  await s('A', 'practice', cmd);
  await s('A', 'practice', cmd);
  const current = await s('A', 'summary');
  assert.equal(current.points, 3);
  assert.equal(current.detail.length, 1);
  assert.equal((await s('B', 'summary', { org })).units, 0);
  for (let i = 0; i < 4; i++) await s('C', 'practice');
  await assert.rejects(s('C', 'practice'), { code: 'P0013' });
  await run('B', 'invite', { org, tag: 'C', role: 'HR' });
  const { id } = (await run('C', 'home')).incoming[0];
  await run('C', 'membersReply', { org, id, decision: 'ACCEPTED' });
  await assert.rejects(s('C', 'order', { org, plan: 'pro', human: true }), {
    code: '42501',
  });
  await assert.rejects(db.sql('SELECT * FROM platform.receipts', 's8_search'), {
    code: '42501',
  });
});
