import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from '../../scripts/s8/database.mjs';
import { schema } from '../../scripts/s9/store.mjs';
test('S9 local-only, default closed, no direct grants or unrestricted S8 simulator', async (t) => {
  const db = await database();
  t.after(() => db.close());
  await assert.rejects(
    db.sql(schema.replace('isolated-organizations', 'wrong')),
    { code: '42501' },
  );
  await db.sql(schema);
  await assert.rejects(db.sql(schema), { code: '42P06' });
  assert.equal(await db.sql('SELECT enabled FROM hr.runtime'), 'f');
  for (const role of ['s5_gateway', 's8_search', 's5_visitor'])
    await assert.rejects(db.sql('SELECT * FROM hr.organizations', role), {
      code: '42501',
    });
  await assert.rejects(db.sql('SELECT hr.directory()', 's8_search'), {
    code: '42501',
  });
});
