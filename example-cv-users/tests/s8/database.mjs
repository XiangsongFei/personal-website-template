import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { database, migration, owner } from '../../scripts/s8/database.mjs';
import { postgresRepository } from '../../scripts/s5/postgres-repository.mjs';
import { startPostgres } from '../../scripts/s5/local-postgres.mjs';

test('empty without S5 rejected atomically', async (t) => {
  const db = await startPostgres({ s8: true });
  t.after(() => db.close());
  await assert.rejects(db.sql(migration), { code: '42501' });
  assert.equal(await db.sql("select to_regnamespace('talent') is null"), 't');
});
test('S5 prerequisite, closed install, rollback, replay, private grants', async (t) => {
  const a = { id: randomUUID(), sid: randomUUID() };
  const db = await database([a.id, randomUUID()]);
  t.after(() => db.close());
  await postgresRepository(db).register(a);
  await assert.rejects(owner(db, a, { action: 'read' }), { code: '42501' });
  await assert.rejects(db.sql(migration), { code: '42P06' });
  await assert.rejects(
    db.sql(
      'BEGIN; UPDATE talent.runtime SET enabled=true; SELECT 1/0; COMMIT;',
    ),
    { code: '22012' },
  );
  assert.equal(await db.sql('SELECT enabled FROM talent.runtime'), 'f');
  for (const role of ['s8_search', 's5_gateway', 's5_visitor'])
    await assert.rejects(db.sql('SELECT * FROM talent.profiles', role), {
      code: '42501',
    });
  await db.sql('UPDATE talent.runtime SET enabled=true');
  const r = await owner(db, a, { action: 'read' });
  assert.equal(r.status, 'NOT_JOINED');
  assert.equal(
    await owner(db, a, {
      site: r.site,
      action: 'save',
      revision: 0,
      request: randomUUID(),
      draft: { values: {}, show: [] },
    }),
    1,
  );
});
