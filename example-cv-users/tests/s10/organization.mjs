import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './fixture.mjs';
import { randomUUID } from 'node:crypto';

test('company history is tenant-scoped, viewer denied, HR owns only their proposals', async (t) => {
  const { run, org, create, ref, send, mail } = await setup(t);
  const other = await create('D');
  const invite = async (tag, role) => {
    await run('B', 'invite', { org, tag, role });
    const { id } = (await run(tag, 'home')).incoming[0];
    await run(tag, 'membersReply', { org, id, decision: 'ACCEPTED' });
  };
  await invite('C', 'HR');
  await invite('E', 'HR');
  await invite('F', 'VIEWER');
  const request = randomUUID();
  const { id } = await send('C', 'intent', { ...ref, request });
  assert.equal((await mail('C', org)).rows[0].name, 'Synthetic');
  assert.equal((await mail('B', org)).rows[0].read, undefined);
  assert.deepEqual((await mail('E', org)).rows, []);
  assert.deepEqual((await mail('D', other)).rows, []);
  assert.deepEqual((await run('F', 'activity', { org, page: 0 })).sent, []);
  await assert.rejects(mail('F', org), { code: '42501' });
  await assert.rejects(mail('D', org), { code: '42501' });
  await assert.rejects(send('E', 'withdraw', { org, id }), { code: '42501' });
  await assert.rejects(send('D', 'withdraw', { org: other, id }), {
    code: '42501',
  });
  await assert.rejects(send('D', 'mark', { id }), { code: '42501' });
  await run('B', 'remove', { org, tag: 'C' });
  await assert.rejects(send('C', 'intent', { ...ref, request }), {
    code: '42501',
  });
  await assert.rejects(mail('C', org), { code: '42501' });
  assert.equal((await mail('A')).rows[0].state, 'CANCELLED');
  assert.equal((await mail('B', org)).rows[0].name, undefined);
  await run('B', 'disable', { org, revision: 3 });
  await assert.rejects(mail('B', org), { code: '42501' });
});
