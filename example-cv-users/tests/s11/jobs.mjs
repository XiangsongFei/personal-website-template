import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fixture, spec } from './fixture.mjs';
import { sql } from '../../scripts/s11/install.mjs';
test('verified roles, cross-company, current revision and replay', async (t) => {
  const { db, call, save, org, create, run } = await fixture(t);
  const other = await create('D');
  await assert.rejects(save({}, 'D'), { code: '42501' });
  const request = randomUUID();
  const first = await save({ request });
  assert.deepEqual(await save({ request }), first);
  for (const item of [
    { ...spec, age: 20 },
    { ...spec, roles: ['arbitrary'] },
    { ...spec, skills: ['School'] },
    { ...spec, years: 70 },
  ])
    await assert.rejects(save({ spec: item }), { code: '22023' });
  const edit = {
    job: first.id,
    revision: first.revision,
    spec: { ...spec, skills: ['sql'] },
  };
  await assert.rejects(save({ ...edit, org: other }, 'D'), { code: 'PT409' });
  const results = await Promise.allSettled([save(edit), save(edit)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(
    results.find((r) => r.status === 'rejected').reason.code,
    'PT409',
  );
  await run('B', 'invite', { org, tag: 'C', role: 'VIEWER' });
  const { id } = (await run('C', 'home')).incoming[0];
  await run('C', 'membersReply', { org, id, decision: 'ACCEPTED' });
  assert.equal((await call('C', { action: 'jobs', org }))[0].revision, 2);
  await assert.rejects(save({}, 'C'), { code: '42501' });
  await run('B', 'role', { org, tag: 'C', role: 'HR' });
  await save({}, 'C');
  await run('B', 'remove', { org, tag: 'C' });
  await assert.rejects(call('C', { action: 'jobs', org }), { code: '42501' });
  await db.restart();
  assert.equal((await call('B', { action: 'jobs', org })).length, 2);
  await db.sql('UPDATE matching.runtime SET enabled=false');
  await assert.rejects(save({ request }), { code: '42501' });
  await assert.rejects(db.sql(sql('rollback')), { code: '42501' });
});
