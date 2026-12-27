import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, facts } from './fixture.mjs';
test('changing contact does not mark an unpublished draft as reviewed', async (t) => {
  const f = await fixture(t);
  await f.open();
  const save = (revision, spec) =>
    f.change('a', 'saveDraft', { spec, revision });
  const publish = (revision, preview, expected = 200) =>
    f.change(
      'a',
      'publishCard',
      {
        revision,
        preview,
        show: Object.keys(facts),
        agree: true,
        contact: true,
        search: true,
        consentVersion: 1,
      },
      expected,
    );
  const first = { ...facts, skills: ['react'] },
    second = { ...facts, skills: ['sql'] };
  await save(0, first);
  await publish(1, first);
  await save(2, second);
  await f.change('a', 'revokeContact', { revision: 3 });
  const own = () => f.post('a', { op: 'self' });
  const current = await own();
  assert.deepEqual(current.draft, second);
  assert.deepEqual(current.approved, first);
  assert.equal(current.contact, false);
  assert.equal(current.draftPending, true);
  await publish(4, second);
  assert.equal((await own()).draftPending, false);
  await f.change('a', 'revokeContact', { revision: 5 });
  assert.equal((await own()).draftPending, false);
  await f.change('a', 'pause', { revision: 6 });
  assert.equal((await own()).approved, null);
  await f.change('a', 'withdraw', { revision: 7, agree: true });
  assert.equal((await own()).contact, false);
  await publish(8, first, 400);
  await publish(8, second);
  assert.equal((await own()).draftPending, false);
});
