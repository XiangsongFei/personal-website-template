import test from 'node:test';
import assert from 'node:assert/strict';
import { taskFixture } from './fixture.mjs';
test('default closure, scoped task revisions, JD and plan controls', async (t) => {
  const { act, db, createTask, run, org } = await taskFixture(t);
  await assert.rejects(createTask(), { code: '42501' });
  await db.sql('UPDATE recruiting.runtime SET enabled=true');
  const { id: task } = await createTask();
  await assert.rejects(act('C', 'view', { task }), { code: '42501' });
  await assert.rejects(act('B', 'confirm', { task, revision: 1 }), {
    code: '22023',
  });
  await act('B', 'edit', { task, revision: 1, jd: 'Edited' });
  await assert.rejects(
    act('B', 'confirm', { task, revision: 1, human: true }),
    { code: 'PT409' },
  );
  await act('B', 'confirm', { task, revision: 2, human: true });
  assert.equal((await act('B', 'view', { task })).jd, 'Edited');
  await act('B', 'pause', { task, revision: 3 });
  await assert.rejects(
    act('B', 'find', { task, revision: 4, page: 0, only: [] }),
    { code: '42501' },
  );
  await act('B', 'resume', { task, revision: 4 });
  await act('B', 'cancel', { task, revision: 5, human: true });
  await assert.rejects(act('B', 'resume', { task, revision: 6 }), {
    code: 'PT409',
  });
  await run('B', 'disable', { org, revision: 3 });
  await assert.rejects(act('B', 'view', { task }), { code: '42501' });
});
