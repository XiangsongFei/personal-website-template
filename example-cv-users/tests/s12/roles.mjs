import test from 'node:test';
import assert from 'node:assert/strict';
import { taskFixture } from './fixture.mjs';
test('role changes and unrelated companies cannot use a task handle or replay a prepared operation', async (t) => {
  const { db, run, org, act, createTask, job, ref, create } =
    await taskFixture(t);
  await db.sql('UPDATE recruiting.runtime SET enabled=true');
  const { id: task } = await createTask();
  const other = await create('D');
  await assert.rejects(act('D', 'view', { org: other, task }), {
    code: '42501',
  });
  for (const [tag, role] of [
    ['C', 'HR'],
    ['E', 'VIEWER'],
  ]) {
    await run('B', 'invite', { org, tag, role });
    const { id } = (await run(tag, 'home')).incoming[0];
    await run(tag, 'membersReply', { id, org, decision: 'ACCEPTED' });
    await assert.rejects(act(tag, 'view', { task }), { code: '42501' });
  }
  await assert.rejects(act('E', 'list'), { code: '42501' });
  await assert.rejects(
    act('E', 'create', {
      job: job.id,
      jobRevision: 1,
      goal: 'Test',
      jd: 'Example',
    }),
    { code: '42501' },
  );
  const { id: own } = await act('C', 'create', {
    job: job.id,
    jobRevision: 1,
    goal: 'Test',
    jd: 'Example',
  });
  await act('C', 'confirm', { task: own, human: true, revision: 1 });
  await act('C', 'prepare', {
    task: own,
    id: ref.id,
    version: ref.revision,
    revision: 2,
    text: 'Draft',
  });
  const { proposal } = await act('C', 'view', { task: own });
  await assert.rejects(
    act('B', 'execute', {
      task: own,
      revision: 3,
      proposal: proposal.id,
      human: true,
    }),
    { code: '42501' },
  );
  await run('B', 'role', { org, tag: 'C', role: 'VIEWER' });
  await assert.rejects(
    act('C', 'execute', {
      task: own,
      revision: 3,
      proposal: proposal.id,
      human: true,
    }),
    { code: '42501' },
  );
  assert.equal(await db.sql('SELECT count(*) FROM hr.intents'), '0');
});
