import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setup } from './fixture.mjs';
test('personal and team plans, idempotent orders and callback, current-source refund, scheduled end and expiry', async (t) => {
  const { db, sendPlatform: s, org } = await setup(t);
  const summary = () => s('B', 'summary', { org });
  assert.equal((await summary()).plan, 'free');
  await assert.rejects(s('A', 'order', { plan: 'enterprise', human: true }), {
    code: '22023',
  });
  const request = randomUUID(),
    args = { org, plan: 'pro', human: true, request };
  const [a, b] = await Promise.all([
    s('B', 'order', args),
    s('B', 'order', args),
  ]);
  assert.deepEqual(a, b);
  const input = { org, id: a.id, human: true };
  await assert.rejects(s('D', 'pay', { id: a.id, human: true }), {
    code: '42501',
  });
  await assert.rejects(s('B', 'pay', { ...input, human: false }), {
    code: '22023',
  });
  const result = await Promise.all([
    s('B', 'pay', input),
    s('B', 'pay', input),
  ]);
  assert.deepEqual(result[0], result[1]);
  assert.equal((await summary()).plan, 'pro');
  assert.equal((await s('B', 'summary')).plan, 'free');
  const expires = (await summary()).until;
  await s('B', 'pay', input);
  assert.equal((await summary()).until, expires);
  await s('B', 'end', input);
  assert.equal((await summary()).state, 'ENDING');
  await s('B', 'resume', input);
  assert.equal((await summary()).state, 'ACTIVE');
  const upgraded = await s('B', 'order', {
    org,
    plan: 'enterprise',
    human: true,
  });
  await s('B', 'pay', { ...input, id: upgraded.id });
  await s('B', 'refund', input);
  await s('B', 'refund', input);
  assert.equal((await summary()).plan, 'enterprise');
  await db.restart();
  assert.equal((await summary()).plan, 'enterprise');
  await db.sql(
    "UPDATE platform.subscriptions SET expires=now()-interval '1 second'",
  );
  assert.equal((await summary()).state, 'EXPIRED');
  assert.equal((await summary()).plan, 'free');
  await s('B', 'pay', { ...input, id: upgraded.id });
  assert.equal((await summary()).plan, 'free');
  const personal = await s('A', 'order', { plan: 'pro', human: true });
  await s('A', 'pay', { id: personal.id, human: true });
  await s('A', 'downgrade', { id: personal.id, human: true });
  assert.equal((await s('A', 'summary')).plan, 'free');
  assert.equal((await s('O', 'desk')).metrics.refunds, 1);
});
