import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, profile } from './fixture.mjs';
test('member lifecycle and tenant boundaries', async (t) => {
  const { db, run, list } = await fixture(t);
  const { org } = await run('B', 'create', { profile });
  const invite = (tag, role = 'HR', by = 'B') =>
    run(by, 'invite', { org, tag, role });
  const reply = async (tag, decision = 'ACCEPTED') =>
    run(tag, 'membersReply', {
      org,
      decision,
      id: (await run(tag, 'home')).incoming[0].id,
    });
  await assert.rejects(run('B', 'leave', { org }), { code: '42501' });
  await invite('C');
  await assert.rejects(invite('C'), { code: '23505' });
  await reply('C', 'DECLINED');
  await invite('C');
  await reply('C');
  await assert.rejects(list('C', org), { code: '42501' });
  await run('B', 'submit', { org, revision: 1 });
  await run('R', 'approve', { org, revision: 2 });
  await list('C', org);
  await assert.rejects(invite('D', 'ADMIN', 'C'), { code: '42501' });
  await run('B', 'role', { org, tag: 'C', role: 'ADMIN' });
  await assert.rejects(invite('D', 'ADMIN', 'C'), { code: '42501' });
  await invite('D', 'VIEWER', 'C');
  await reply('D');
  await assert.rejects(run('D', 'remove', { org, tag: 'C' }), {
    code: '42501',
  });
  await assert.rejects(run('C', 'remove', { org, tag: 'B' }), {
    code: '42501',
  });
  await run('D', 'leave', { org });
  await assert.rejects(list('D', org), { code: '42501' });
  await invite('E');
  const id = (await run('E', 'home')).incoming[0].id;
  await db.sql("UPDATE hr.invites SET expires=now()-interval '1 minute'");
  await assert.rejects(
    run('E', 'membersReply', { org, id, decision: 'ACCEPTED' }),
    { code: '42501' },
  );
  await run('B', 'remove', { org, tag: 'C' });
  await assert.rejects(list('C', org), { code: '42501' });
});
