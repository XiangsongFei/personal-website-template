import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../s10/fixture.mjs';
import { schema, sql } from '../../scripts/s11/install.mjs';
test('wrong target, failed transaction, closed gate, least privilege, guarded rollback', async (t) => {
  const { db } = await setup(t);
  await assert.rejects(
    db.sql(sql('01-requirements').replace('offline-match', 'unexpected')),
    { code: '42501' },
  );
  await assert.rejects(
    db.sql(sql('01-requirements').replace('COMMIT;', 'SELECT 1/0;COMMIT;')),
    { code: '22012' },
  );
  assert.equal(await db.sql("SELECT to_regnamespace('matching') IS NULL"), 't');
  await schema(db);
  assert.equal(await db.sql('SELECT enabled FROM matching.runtime'), 'f');
  await assert.rejects(schema(db), { code: '42P06' });
  for (const role of ['s8_search', 's5_gateway', 's5_visitor'])
    await assert.rejects(db.sql('SELECT * FROM matching.jobs', role), {
      code: '42501',
    });
  await db.sql('UPDATE matching.runtime SET enabled=true');
  await assert.rejects(db.sql(sql('rollback')), { code: '42501' });
  await db.sql('UPDATE matching.runtime SET enabled=false');
  await db.sql(sql('rollback'));
  assert.equal(
    await db.sql(
      "SELECT to_regnamespace('matching') IS NULL AND to_regnamespace('inbox') IS NOT NULL",
    ),
    't',
  );
});
