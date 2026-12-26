import { randomUUID } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, profile } from './fixture.mjs';
import { execute } from '../../scripts/s8/commands.mjs';
test('company CAS, frozen inviter, restricted activity and exact bookmark retries', async (t) => {
  const { actors, db, run, list } = await fixture(t);
  const { org } = await run('B', 'create', { profile });
  const update = () => run('B', 'edit', { org, revision: 1, profile });
  const writes = await Promise.allSettled([update(), update()]);
  assert.equal(writes.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(
    writes.find((x) => x.status === 'rejected').reason.code,
    'PT409',
  );
  await run('B', 'submit', { org, revision: 2 });
  await run('R', 'approve', { org, revision: 3 });
  for (const [tag, role] of [
    ['C', 'HR'],
    ['D', 'VIEWER'],
    ['E', 'ADMIN'],
  ]) {
    await run('B', 'invite', { org, tag, role });
    const { id } = (await run(tag, 'home')).incoming[0];
    await run(tag, 'membersReply', { org, id, decision: 'ACCEPTED' });
  }
  await assert.rejects(run('E', 'edit', { org, revision: 4, profile }), {
    code: '42501',
  });
  await run('E', 'invite', { org, tag: 'F', role: 'HR' });
  const invitation = (await run('F', 'home')).incoming[0];
  await db.sql(
    `INSERT INTO talent.frozen SELECT id FROM site_data.sites WHERE owner_auth_user_id='${actors.E.id}'`,
  );
  assert.equal((await run('F', 'home')).incoming.length, 0);
  await assert.rejects(
    run('F', 'membersReply', { org, id: invitation.id, decision: 'ACCEPTED' }),
    { code: '42501' },
  );
  const { site } = await execute(db, actors.A, { action: 'read' });
  const save = (action, revision, cmd) =>
    execute(db, actors.A, {
      action,
      revision,
      site,
      request: randomUUID(),
      ...cmd,
    });
  await save('save', 0, {
    draft: { values: { roles: 'Frontend' }, show: ['roles'], sources: {} },
  });
  await save('confirm', 1, { agree: true, search: true, contact: true });
  const { id, revision } = (await list('B', org)).items[0];
  const ref = { id, revision, org };
  const request = randomUUID();
  const add = () => run('B', 'saveTalent', { ...ref, request });
  assert.deepEqual(await add(), await add());
  await assert.rejects(run('B', 'unsave', { ...ref, request }), {
    code: 'PT409',
  });
  await assert.rejects(run('B', 'saveTalent', ref), { code: '23505' });
  const key = randomUUID();
  const remove = () => run('B', 'unsave', { ...ref, request: key });
  assert.deepEqual(await remove(), await remove());
  assert.deepEqual((await run('B', 'activity', { org, page: 0 })).saved, []);
  assert.equal((await list('B', org)).items[0].saved, false);
  await run('B', 'intent', ref);
  for (const actor of ['C', 'D'])
    assert.deepEqual((await run(actor, 'activity', { org, page: 0 })).sent, []);
  await run('B', 'disable', { org, revision: 4 });
  await assert.rejects(add(), { code: '42501' });
});
