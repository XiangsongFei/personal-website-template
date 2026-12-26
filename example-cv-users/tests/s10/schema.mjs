import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../s9/fixture.mjs';
import { schema } from '../../scripts/s10/schema.mjs';
test('only isolated installation, default off, transactional rollback and no direct reads', async (t) => {
  const { db } = await fixture(t);
  await assert.rejects(db.sql(schema.replace('inbox-fixture', 'other')), {
    code: '42501',
  });
  await assert.rejects(
    db.sql(schema.replace('COMMIT;', 'SELECT 1/0;COMMIT;')),
    { code: '22012' },
  );
  assert.equal(await db.sql("SELECT to_regnamespace('inbox') IS NULL"), 't');
  await db.sql(schema);
  await assert.rejects(db.sql(schema), { code: '42P06' });
  assert.equal(await db.sql('SELECT enabled FROM inbox.runtime'), 'f');
  for (const role of ['s5_gateway', 's8_search', 's5_visitor'])
    await assert.rejects(db.sql('SELECT * FROM inbox.deliveries', role), {
      code: '42501',
    });
});
