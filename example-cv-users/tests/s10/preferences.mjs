import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './fixture.mjs';
test('independent badge, immutable reads, read-all, block, opt-out and restart', async (t) => {
  const { org, db, create, send, ref, mail, list } = await setup(t);
  const other = await create('D');
  const { id } = await send('B', 'intent', ref);
  await send('D', 'intent', { ...ref, org: other });
  assert.equal((await mail('A')).unread, 2);
  assert.deepEqual(await send('A', 'badge'), { unread: 2 });
  await send('A', 'settings', { accepting: true, badges: false });
  assert.equal((await mail('A')).unread, 2);
  assert.deepEqual(await send('A', 'badge'), { unread: 0 });
  await send('A', 'mark', { id });
  await send('A', 'mark', { id });
  assert.equal((await mail('A')).unread, 1);
  await send('A', 'readAll');
  await db.restart();
  const result = await mail('A');
  assert.equal(result.unread, 0);
  assert.equal(result.badges, false);
  assert.deepEqual(await send('A', 'badge'), { unread: 0 });
  await send('A', 'block', { org });
  assert.equal((await mail('A')).blocked.length, 1);
  await assert.rejects(send('B', 'intent', ref), { code: '42501' });
  assert.equal((await mail('D', other)).rows[0].state, 'PENDING');
  await send('A', 'unblock', { org });
  assert.equal((await mail('B', org)).rows[0].state, 'CANCELLED');
  await send('A', 'settings', { accepting: false, badges: true });
  await assert.rejects(send('B', 'intent', ref), { code: '42501' });
  assert.equal((await mail('D', other)).rows[0].state, 'CANCELLED');
  assert.equal((await list('B', org)).items.length, 1);
  await send('A', 'settings', { accepting: true, badges: true });
  assert.equal(
    (await mail('A')).rows.some((x) => x.state === 'PENDING'),
    false,
  );
});
