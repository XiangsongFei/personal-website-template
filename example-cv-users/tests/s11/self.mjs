import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, spec } from './fixture.mjs';
import { dispatch } from '../../scripts/s11/store.mjs';
import { explain, suggestions } from '../../lib/matching/explain.ts';
test('self cannot select another profile or access any unconfirmed field', async (t) => {
  const { actors, db, edit, call } = await fixture(t, true);
  const compare = { action: 'compare', spec };
  const old = await call('A', compare);
  assert.deepEqual(suggestions(explain(spec, old.facts)), ['react', 'sql']);
  assert.equal(await call('D', compare), null);
  await assert.rejects(
    dispatch(db, actors.D, {
      action: 'matching',
      payload: { ...compare, id: actors.A.id },
    }),
    { status: 400 },
  );
  await edit('save', 2, {
    draft: {
      values: { roles: 'Frontend', skills: 'React, SQL', projects: 'Private' },
      show: ['roles', 'skills'],
      sources: {},
    },
  });
  assert.deepEqual(await call('A', compare), old);
  await edit('confirm', 3, { agree: true, search: true, contact: false });
  const latest = await call('A', compare);
  assert.deepEqual(suggestions(explain(spec, latest.facts)), []);
  assert.ok(!JSON.stringify(latest).includes('Private'));
  await edit('withdraw', 4);
  assert.equal(await call('A', compare), null);
});
