import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from '../../scripts/s8/database.mjs';
import { seed } from '../../scripts/s8/seed.mjs';
import { search } from '../../scripts/s8/search.mjs';
test('search, combined filters, stable pagination, revoked detail and closed mode', async (t) => {
  const db = await database();
  t.after(() => db.close());
  await seed(db, 300);
  const list = (filters = {}, page = 0) =>
    search(db, { action: 'search', filters, page });
  assert.deepEqual((await list()).items, []);
  await db.sql('UPDATE talent.runtime SET enabled=true');
  const first = await list();
  assert.equal(first.items.length, 12);
  assert.deepEqual(await list(), first);
  assert.equal(
    new Set([...first.items, ...(await list({}, 1)).items].map((x) => x.id))
      .size,
    24,
  );
  const results = await list({
    skills: 'rEaCt,sql',
    roles: 'Frontend',
    q: 'ＦＲＯＮＴ',
    min: '1',
    max: '10',
    cities: '深圳',
    type: '全职',
    industry: 'Tech',
    languages: 'English',
    availability: '两周内',
    status: '积极求职',
  });
  assert.ok(results.items.length);
  for (const { fields } of results.items) {
    assert.match(fields.skills, /React|SQL/);
    assert.ok(+fields.years >= 1 && +fields.years <= 10);
    assert.match(fields.cities, /深圳/);
  }
  assert.ok((await list({ q: '数据分析' })).items.length);
  assert.equal((await list({ q: 'unknownxyz' })).items.length, 0);
  await assert.rejects(list({ age: '25' }), { status: 400 });
  await assert.rejects(list({ min: '8', max: '2' }), { status: 400 });
  await assert.rejects(list({ min: '-1' }), { status: 400 });
  assert.ok((await list({ max: '3' })).items.length);
  assert.ok((await list({ min: '8' })).items.length);
  const item = first.items[0];
  const detail = () => search(db, { action: 'detail', id: item.id });
  assert.deepEqual(await detail(), item);
  await db.sql(`DELETE FROM talent.projection WHERE id='${item.id}'`);
  assert.equal(await detail(), null);
  await db.sql('UPDATE talent.runtime SET enabled=false');
  assert.deepEqual((await list()).items, []);
});
