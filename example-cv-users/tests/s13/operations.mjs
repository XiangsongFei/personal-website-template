import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setup } from './fixture.mjs';
test('separate operator, reviewer, owner, ticket access, freeze and organization closure', async (t) => {
  const { db, sendPlatform: s, org, run, list } = await setup(t);
  for (const tag of ['A', 'B', 'C', 'R'])
    await assert.rejects(s(tag, 'desk'), { code: '42501' });
  assert.equal((await s('R', 'identity')).reviewer, true);
  assert.equal((await s('O', 'identity')).reviewer, false);
  await assert.rejects(s('O', 'freeze', { tag: 'O', human: true }), {
    code: '42501',
  });
  await assert.rejects(s('O', 'freeze', { tag: 'R', human: true }), {
    code: '42501',
  });
  await assert.rejects(s('B', 'freeze', { tag: 'C', human: true }), {
    code: '42501',
  });
  await assert.rejects(s('O', 'restore', { tag: 'C', human: true }), {
    code: '42501',
  });
  await s('O', 'freeze', { tag: 'A', human: true });
  assert.equal((await list('B', org)).items.length, 0);
  await assert.rejects(s('A', 'summary'), { code: '42501' });
  await s('O', 'restore', { tag: 'A', human: true });
  assert.equal((await list('B', org)).items.length, 1);
  const x = await s('A', 'report', {
    subject: 'CONTACT',
    details: 'Unexpected proposal',
  });
  assert.equal((await s('B', 'cases')).length, 0);
  await assert.rejects(
    s('R', 'resolve', {
      id: x.id,
      state: 'REVIEW',
      revision: 1,
      human: true,
      response: 'test',
    }),
    { code: '42501' },
  );
  const review = {
    id: x.id,
    state: 'REVIEW',
    revision: 1,
    human: true,
    response: 'Manual review',
  };
  await s('O', 'resolve', review);
  await assert.rejects(s('O', 'resolve', review), { code: 'PT409' });
  await s('O', 'resolve', {
    ...review,
    revision: 2,
    state: 'RESOLVED',
    response: 'Reviewed',
  });
  assert.equal((await s('A', 'cases'))[0].state, 'RESOLVED');
  const metrics = (await s('O', 'desk')).metrics;
  assert.equal(metrics.openCases, 0);
  await s('O', 'disableOrg', { id: org, revision: 3, human: true });
  await assert.rejects(list('B', org), { code: '42501' });
  await assert.rejects(run('O', 'approve', { org, revision: 3 }), {
    code: '42501',
  });
  const request = randomUUID();
  await s('C', 'practice', { request });
  await s('C', 'practice', { request });
  assert.equal((await s('C', 'summary')).units, 1);
  await db.sql('UPDATE platform.runtime SET enabled=false');
  await assert.rejects(s('O', 'desk'), { code: '42501' });
});
