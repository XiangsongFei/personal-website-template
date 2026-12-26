import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, facts } from './fixture.mjs';
test('signed draft, explicit projection, revision checks, withdrawal and private workspace isolation', async (t) => {
  const { post, change, open, sql } = await fixture(t);
  await post('a', { op: 'self' }, 403);
  await open();
  assert.equal((await post('a', { op: 'self' })).state, 'not_joined');
  const input = { request: crypto.randomUUID(), revision: 0, spec: facts };
  const [a, b] = await Promise.all([
    change('a', 'saveDraft', input),
    change('a', 'saveDraft', input),
  ]);
  assert.equal(a.revision, 1);
  assert.deepEqual(b, a);
  assert.equal((await post('b', { op: 'self' })).draft, null);
  const publish = {
    agree: true,
    search: true,
    contact: false,
    consentVersion: 1,
    show: ['skills'],
    revision: 1,
    preview: {
      skills: facts.skills,
      years: null,
      cities: [],
      roles: [],
      type: [],
    },
  };
  await change('a', 'publishCard', { ...publish, preview: facts }, 400);
  await change('a', 'publishCard', publish);
  const active = await post('a', { op: 'self' });
  assert.deepEqual(active.approved, publish.preview);
  assert.equal(active.contact, false);
  await change('a', 'saveDraft', {
    revision: 2,
    spec: { ...facts, skills: ['java'] },
  });
  assert.deepEqual((await post('a', { op: 'self' })).approved, publish.preview);
  await change('a', 'publishCard', publish, 409);
  await change('a', 'withdraw', { revision: 3, agree: true });
  assert.equal((await post('a', { op: 'self' })).approved, null);
  assert.equal(await sql('SELECT count(*) FROM cv_recruit.consents'), '2');
  assert.equal(
    await sql('SELECT count(*) FROM cv_product_private.revisions'),
    '0',
  );
});
