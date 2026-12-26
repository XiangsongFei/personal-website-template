import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { taskFixture } from './fixture.mjs';
test('manual selection, approval scope, concurrent execution, restart and terminal status', async (t) => {
  const { db, act, createTask, edit, mail, org, send, run } =
    await taskFixture(t);
  await db.sql('UPDATE recruiting.runtime SET enabled=true');
  await edit('save', 2, {
    draft: {
      values: { roles: 'Frontend', skills: 'SQL', projects: 'Secret' },
      show: ['roles', 'skills'],
      sources: {},
    },
  });
  await edit('confirm', 3, { agree: true, search: true, contact: true });
  const { id: task } = await createTask();
  await act('B', 'confirm', { task, revision: 1, human: true });
  const page = await act('B', 'find', {
    task,
    revision: 2,
    page: 0,
    only: ['skills'],
  });
  assert.equal(page.items.length, 1);
  const hit = page.items[0];
  assert.equal(JSON.stringify(page).includes('Secret'), false);
  const draft = {
    task,
    revision: 2,
    id: hit.id,
    version: hit.revision,
    text: 'Sample invitation',
  };
  await act('B', 'prepare', draft);
  const proposal = (await act('B', 'view', { task })).proposal.id;
  const args = { task, revision: 3, proposal, request: randomUUID() };
  await assert.rejects(act('B', 'execute', args), { code: '22023' });
  await assert.rejects(act('C', 'execute', { ...args, human: true }), {
    code: '42501',
  });
  assert.equal((await mail('A')).rows.length, 0);
  const execute = () => act('B', 'execute', { ...args, human: true });
  const [a, b] = await Promise.all([execute(), execute()]);
  assert.deepEqual(a, b);
  await db.restart();
  assert.deepEqual(await execute(), a);
  const received = (await mail('A')).rows;
  assert.equal(received.length, 1);
  await send('A', 'respond', { id: received[0].id, org, decision: 'ACCEPTED' });
  await edit('withdraw', 4);
  const report = await act('B', 'view', { task });
  assert.equal(report.progress[0].state, 'ACCEPTED');
  assert.equal(report.proposal, undefined);
  await run('B', 'disable', { org, revision: 3 });
  await assert.rejects(execute(), { code: '42501' });
});
test('old approval cannot survive a pause, block or job edit', async (t) => {
  const { db, act, createTask, ref, send, save, job, mail } =
    await taskFixture(t);
  await db.sql('UPDATE recruiting.runtime SET enabled=true');
  const { id: task } = await createTask();
  await act('B', 'confirm', { task, revision: 1, human: true });
  const prep = (revision) =>
    act('B', 'prepare', {
      task,
      revision,
      id: ref.id,
      version: ref.revision,
      text: 'Draft',
    });
  await prep(2);
  const old = (await act('B', 'view', { task })).proposal;
  await act('B', 'pause', { task, revision: 3 });
  await act('B', 'resume', { task, revision: 4 });
  await assert.rejects(
    act('B', 'execute', { task, revision: 5, human: true, proposal: old.id }),
    { code: '42501' },
  );
  await prep(5);
  const current = (await act('B', 'view', { task })).proposal;
  await send('A', 'settings', { badges: true, accepting: false });
  await assert.rejects(
    act('B', 'execute', {
      task,
      revision: 6,
      human: true,
      proposal: current.id,
    }),
    { code: '42501' },
  );
  assert.equal((await mail('A')).rows.length, 0);
  await save({ job: job.id, revision: 1 });
  await assert.rejects(
    act('B', 'find', { task, revision: 6, page: 0, only: [] }),
    { code: 'PT409' },
  );
  assert.equal((await act('B', 'view', { task })).spec, null);
});
