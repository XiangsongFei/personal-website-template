import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { taskFixture } from './fixture.mjs';

test('restoration never revives a suspended ticket and receipt lookup cannot send', async (t) => {
  const { org, act, db, actors, send, run, ref, job } = await taskFixture(t);
  await db.sql('UPDATE recruiting.runtime SET enabled=true');
  await run('B', 'invite', { org, role: 'HR', tag: 'C' });
  await run('C', 'membersReply', {
    org,
    id: (await run('C', 'home')).incoming[0].id,
    decision: 'ACCEPTED',
  });
  const request = randomUUID();
  const item = await act('C', 'create', {
    request,
    job: job.id,
    jobRevision: 1,
    goal: 'Demo',
    jd: 'Demo',
  });
  const task = item.id;
  assert.deepEqual(await act('C', 'receipt', { request }), item);
  assert.deepEqual(await act('B', 'receipt', { request }), {});
  await act('C', 'confirm', { task, revision: 1, human: true });
  let revision = 2;
  for (const interrupt of [
    async () => {
      await send('A', 'settings', { accepting: false, badges: true });
      await send('A', 'settings', { accepting: true, badges: true });
    },
    async () => {
      // Model a pre-existing block without generating an unrelated contact.
      await db.sql(
        `INSERT INTO inbox.blocked (recipient,org) VALUES ('${actors.A.id}','${org}')`,
      );
      await send('A', 'unblock', { org });
    },
    async () => {
      for (const role of ['VIEWER', 'HR'])
        await run('B', 'role', { org, tag: 'C', role });
    },
    ...['A', 'C'].map(
      (tag) => async () =>
        db.sql(
          "INSERT INTO talent.frozen SELECT id FROM site_data.sites WHERE owner_auth_user_id='" +
            actors[tag].id +
            "'; DELETE FROM talent.frozen WHERE site_id IN(SELECT id FROM site_data.sites WHERE owner_auth_user_id='" +
            actors[tag].id +
            "')",
        ),
    ),
  ]) {
    await act('C', 'prepare', {
      task,
      revision,
      id: ref.id,
      version: ref.revision,
      text: 'Sample',
    });
    revision++;
    const { proposal, history } = await act('C', 'view', { task });
    assert.equal(history[0].operation, 'prepare');
    assert.ok(proposal);
    await interrupt();
    assert.equal((await act('C', 'view', { task })).proposal, undefined);
    await assert.rejects(
      act('C', 'execute', {
        task,
        revision,
        proposal: proposal.id,
        human: true,
      }),
      { code: '42501' },
    );
  }
  assert.equal(await db.sql('SELECT count(*) FROM hr.intents'), '0');
  await run('B', 'remove', { org, tag: 'C' });
  await assert.rejects(act('C', 'receipt', { request }), { code: '42501' });
});
test('a delivered and withdrawn intent permits an actual block and revokes outstanding approval', async (t) => {
  const { org, act, db, send, ref, createTask } = await taskFixture(t);
  await db.sql('UPDATE recruiting.runtime SET enabled=true');
  const { id } = await send('B', 'intent', ref);
  await send('B', 'withdraw', { org, id });
  // Advance only the synthetic prior intent past S10 cooldown.
  await db.sql("UPDATE hr.intents SET created=now()-interval '11 minutes'");
  const { id: task } = await createTask();
  await act('B', 'confirm', { task, revision: 1, human: true });
  await act('B', 'prepare', {
    task,
    revision: 2,
    id: ref.id,
    version: ref.revision,
    text: 'Example',
  });
  const before = await act('B', 'view', { task });
  assert.ok(before.proposal);
  await send('A', 'block', { org });
  await send('A', 'unblock', { org });
  assert.equal((await act('B', 'view', { task })).proposal, undefined);
  await assert.rejects(
    act('B', 'execute', {
      task,
      revision: 3,
      human: true,
      proposal: before.proposal.id,
    }),
    { code: '42501' },
  );
  assert.equal(await db.sql('SELECT count(*) FROM hr.intents'), '1');
});
test('simultaneous preparation and opt-out cannot leave a revivable approval', async (t) => {
  const { db, createTask, act, ref, send } = await taskFixture(t);
  await db.sql('UPDATE recruiting.runtime SET enabled=true');
  const { id: task } = await createTask();
  await act('B', 'confirm', { task, revision: 1, human: true });
  const [prepare, stop] = await Promise.allSettled([
    act('B', 'prepare', {
      task,
      revision: 2,
      id: ref.id,
      version: ref.revision,
      text: 'Demo',
    }),
    send('A', 'settings', { accepting: false, badges: true }),
  ]);
  assert.equal(stop.status, 'fulfilled');
  if (prepare.status === 'rejected') assert.equal(prepare.reason.code, '42501');
  await send('A', 'settings', { accepting: true, badges: true });
  assert.equal((await act('B', 'view', { task })).proposal, undefined);
  assert.equal(await db.sql('SELECT count(*) FROM hr.intents'), '0');
});
