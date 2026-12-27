import { parseCommand } from '../../lib/recruitment/contract.ts';
import { validFilters, keywordCodes } from '../../lib/recruitment/search.ts';
import { fixture, facts } from './fixture.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
test('controlled keyword and filter vocabulary rejects sensitive, negative and impossible inputs', () => {
  assert.deepEqual(keywordCodes('ＲＥＡＣＴ'), ['skills:react']);
  assert.ok(keywordCodes('前端').includes('roles:frontend'));
  assert.ok(keywordCodes('front end').includes('roles:frontend'));
  assert.deepEqual(keywordCodes('Private name'), []);
  for (const filters of [
    { min: 0, max: 1 },
    { max: 0 },
    { min: 30 },
    {
      industry: ['tech', 'edu'],
      languages: ['zh'],
      keywords: ['skills:react'],
    },
  ])
    assert.ok(validFilters(filters));
  for (const filters of [
    { min: 8, max: 2 },
    { min: 31 },
    { max: 3.5 },
    { min: -1 },
    { age: [20] },
    { name: ['A'] },
    { skills: ['react', 'react'] },
    { keywords: ['name:a'] },
    { keywords: ['roles:frontend:proxy'] },
    { languages: ['hidden'] },
  ])
    assert.equal(
      parseCommand({
        op: 'browse',
        org: crypto.randomUUID(),
        filters,
        page: 0,
      }),
      null,
    );
});
test(
  'filters across authorized preferences, distinct pages, no hidden counts or hidden skill inference',
  { timeout: 150000 },
  async (t) => {
    const f = await fixture(t);
    await f.open();
    const r = await f.account('r');
    await f.sql(
      `INSERT INTO cv_recruit.staff VALUES('${r.id}','review',now()+interval '1 hour')`,
    );
    const { org } = await f.change('owner', 'createOrg', { name: 'Test' });
    await f.change('owner', 'submitOrg', { org, revision: 1 });
    await f.change('r', 'approve', { org, revision: 2, human: true });
    const details = {
      industry: ['tech'],
      status: ['open'],
      availability: ['now'],
      languages: ['zh', 'en'],
      remote: ['hybrid'],
    };
    for (let i = 0; i < 12; i++) {
      const spec = { ...facts, years: i, skills: [i % 2 ? 'sql' : 'react'] },
        tag = 'user' + i;
      await f.change(tag, 'saveDraft', { revision: 0, spec, details });
      const show = [
        'roles',
        'type',
        'cities',
        ...(i < 11 ? ['skills', 'years', ...Object.keys(details)] : []),
      ];
      await f.change(tag, 'publishCard', {
        revision: 1,
        show,
        agree: true,
        contact: false,
        search: true,
        consentVersion: 2,
        preview: i < 11 ? spec : { ...spec, skills: [], years: null },
        disclosure: i < 11 ? details : {},
      });
    }
    const search = (filters = {}, page = 0, sort = 'newest') =>
      f.post('owner', { op: 'browse', org, filters, sort, page });
    const filters = {
      industry: ['design', 'tech'],
      languages: ['en'],
      type: ['part', 'full'],
      cities: ['london', 'shanghai'],
      remote: ['hybrid'],
      availability: ['now'],
      status: ['open'],
    };
    const one = await search(filters),
      two = await search(filters, 1);
    assert.equal(one.items.length, 10);
    assert.equal(one.more, true);
    assert.equal(two.items.length, 1);
    assert.equal(two.more, false);
    assert.equal(
      new Set([...one.items, ...two.items].map((x) => x.id)).size,
      11,
    );
    assert.deepEqual(
      (await search(filters)).items.map((x) => x.id),
      one.items.map((x) => x.id),
    );
    assert.equal(
      (await search(filters, 0, 'oldest')).items[0].id,
      two.items[0].id,
    );
    assert.equal(
      (await search({ keywords: keywordCodes('React') })).items.length,
      6,
    );
    assert.equal(
      (await search({ keywords: keywordCodes('sql') })).items.length,
      5,
    );
    assert.equal((await search({ min: 8 })).items.length, 3);
    assert.equal((await search({ max: 2 })).items.length, 3);
    assert.equal((await search({ min: 8, max: 8 })).items.length, 1);
    await f.post(
      'owner',
      { op: 'browse', org, filters: { min: 8, max: 2 } },
      400,
    );
    await f.post(
      'owner',
      { op: 'browse', org, filters: { gender: ['unknown'] } },
      400,
    );
    const { id: job } = await f.change('owner', 'saveJob', {
      org,
      spec: facts,
      revision: 0,
      title: 'Match',
    });
    const match = (only) =>
      f.post('owner', { op: 'match', org, job, jobRevision: 1, only, page: 0 });
    assert.equal((await match(['skills'])).items.length, 0);
    assert.equal((await match(['years'])).items.length, 7);
    assert.equal((await match([])).items.length, 10);
    await f.change('user10', 'withdraw', { revision: 2, agree: true });
    assert.equal((await search(filters)).more, false);
    assert.equal((await search(filters, 1)).items.length, 0);
  },
);
