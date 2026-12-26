import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { taskFixture } from '../s12/fixture.mjs';
import { sql } from '../../scripts/s13/store.mjs';
test('closed plans, free quota and concurrent slots, failed operations cost nothing', async (t) => {
  const { db, createTask, act } = await taskFixture(t);
  await db.sql('UPDATE recruiting.runtime SET enabled=true');
  await assert.rejects(db.sql(sql('01-plans').replace('demo-only', 'wrong')), {
    code: '42501',
  });
  await db.sql(sql('01-plans'));
  await assert.rejects(createTask(), { code: '42501' });
  await db.sql('UPDATE platform.runtime SET enabled=true');
  const request = randomUUID();
  const a = await createTask({ request });
  assert.deepEqual(await createTask({ request }), a);
  const b = await createTask();
  const result = await Promise.allSettled(
    [a, b].map((x) =>
      act('B', 'confirm', { task: x.id, revision: 1, human: true }),
    ),
  );
  assert.equal(result.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(
    result.find((x) => x.status === 'rejected').reason.code,
    'P0013',
  );
  const winner = result[0].status === 'fulfilled' ? a : b,
    other = winner === a ? b : a;
  await act('B', 'pause', { task: winner.id, revision: 2 });
  await act('B', 'confirm', { task: other.id, revision: 1, human: true });
  await assert.rejects(
    act('B', 'prepare', {
      task: other.id,
      revision: 2,
      id: randomUUID(),
      version: 1,
      text: 'Draft',
    }),
    { code: '42501' },
  );
  await createTask();
  await createTask();
  await assert.rejects(createTask(), { code: 'P0013' });
  assert.equal(
    await db.sql('SELECT sum(units),sum(demo_points) FROM platform.usage'),
    '4|8',
  );
  await assert.rejects(db.sql('select * from platform.orders', 's5_gateway'), {
    code: '42501',
  });
});
