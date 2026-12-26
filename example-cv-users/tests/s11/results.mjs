import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, spec } from './fixture.mjs';
import { seed } from '../../scripts/s8/seed.mjs';
import { sql } from '../../scripts/s11/install.mjs';

test('projection-only pages, personal comparison, role, consent, preference and old explanations', async (t) => {
  const { db, call, save, org, ref, edit, send, run, create } = await fixture(
    t,
    true,
  );
  const { id: job } = await save();
  const find = { action: 'find', job, org, revision: 1, page: 0, only: [] };
  const first = await call('B', find);
  assert.equal(first.items.length, 1);
  const hit = first.items[0];
  assert.equal(hit.id, ref.id);
  assert.equal(hit.contact, true);
  assert.deepEqual(hit.facts, {
    roles: ['frontend'],
    skills: [],
    type: [],
    cities: [],
    years: null,
  });
  assert.deepEqual(Object.keys(hit).sort(), [
    'contact',
    'facts',
    'id',
    'revision',
  ]);
  assert.ok(!JSON.stringify(first).match(/Synthetic|secret/));
  const inspect = {
    action: 'inspect',
    org,
    job,
    revision: 1,
    id: hit.id,
    version: hit.revision,
  };
  assert.deepEqual(await call('B', inspect), hit);
  const compare = { action: 'compare', spec };
  assert.deepEqual((await call('A', compare)).facts, hit.facts);
  assert.equal(await call('C', compare), null);
  await assert.rejects(call('C', { ...compare, id: hit.id }), {
    code: '22023',
  });
  await assert.rejects(call('C', find), { code: '42501' });
  const other = await create('D');
  await assert.rejects(call('D', { ...find, org: other }), { code: 'PT409' });
  await assert.rejects(call('B', { ...find, only: ['languages'] }), {
    code: '22023',
  });
  await send('B', 'intent', ref);
  await send('A', 'block', { org });
  assert.equal((await call('B', inspect)).contact, false);
  assert.deepEqual((await call('B', find)).items[0].facts, hit.facts);
  await edit('revoke', 2);
  assert.equal(await call('B', inspect), null);
  assert.equal((await call('B', find)).items[0].contact, false);
  await edit('pause', 3);
  assert.deepEqual((await call('B', find)).items, []);
  assert.equal(await call('A', compare), null);
  await edit('confirm', 4, { agree: true, search: true, contact: false });
  await edit('withdraw', 5);
  assert.deepEqual((await call('B', find)).items, []);
  await seed(db, 300);
  const page = await call('B', find);
  assert.ok(page.more);
  assert.equal(page.items.length, 10);
  assert.deepEqual(await call('B', find), page);
  assert.equal(
    new Set(
      [...page.items, ...(await call('B', { ...find, page: 1 })).items].map(
        (x) => x.id,
      ),
    ).size,
    20,
  );
  const filtered = await call('B', {
    ...find,
    only: ['roles', 'cities', 'type'],
  });
  assert.equal(filtered.items.length, 0);
  const matching = await call('B', { ...find, only: ['skills'] });
  assert.ok(!matching.items.length);
  await save({
    job,
    revision: 1,
    spec: { ...spec, cities: ['shenzhen'], skills: ['react'] },
  });
  await assert.rejects(call('B', find), { code: 'PT409' });
  const exact = await call('B', {
    ...find,
    revision: 2,
    only: ['roles', 'cities', 'skills', 'type', 'years'],
  });
  assert.ok(exact.items.length > 0);
  for (const x of exact.items) {
    assert.ok(x.facts.skills.includes('react'));
    assert.ok(x.facts.years >= 2);
    assert.ok(x.facts.cities.includes('shenzhen'));
  }
  await db.sql(
    "UPDATE hr.organizations SET valid_until=now()-interval '1 second'",
  );
  await assert.rejects(call('B', { ...find, revision: 2 }), { code: '42501' });
  await run('B', 'disable', { org, revision: 3 });
  await assert.rejects(call('B', inspect), { code: '42501' });
});
test('empty full rollback keeps S8–S10 intact', async (t) => {
  const { db } = await fixture(t, true);
  await db.sql('UPDATE matching.runtime SET enabled=false');
  await db.sql(sql('rollback'));
  assert.equal(
    await db.sql(
      "SELECT to_regnamespace('matching') IS NULL AND to_regprocedure('site_api.notifications(jsonb)') IS NOT NULL",
    ),
    't',
  );
});
