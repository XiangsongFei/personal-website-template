import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, profile } from './fixture.mjs';
import { execute } from '../../scripts/s8/commands.mjs';
import { directory } from '../../scripts/s9/store.mjs';
import { randomUUID } from 'node:crypto';
test('tenant bookmarks, current consent, cooldown, expiry, withdrawal and recovery', async (t) => {
  const { db, actors, run, list } = await fixture(t);
  const create = async (tag) => {
    const { org } = await run(tag, 'create', { profile });
    await run(tag, 'submit', { org, revision: 1 });
    await run('R', 'approve', { org, revision: 2 });
    return org;
  };
  const org = await create('B'),
    second = await create('D');
  const { site } = await execute(db, actors.A, { action: 'read' });
  const edit = (action, revision, fields = {}) =>
    execute(db, actors.A, {
      action,
      revision,
      request: randomUUID(),
      site,
      ...fields,
    });
  const consent = { agree: true, contact: true, search: true };
  await edit('save', 0, {
    draft: {
      values: { name: 'Private', roles: 'Frontend', projects: 'PrivateMarker' },
      sources: {},
      show: ['roles'],
    },
  });
  await edit('confirm', 1, consent);
  const hit = (await list('B', org)).items[0];
  const ref = { org, id: hit.id, revision: hit.revision };
  const activity = () => run('B', 'activity', { org, page: 0 });
  await assert.rejects(run('D', 'saveTalent', ref), { code: '42501' });
  await run('B', 'saveTalent', ref);
  assert.equal((await list('D', second)).items[0].saved, false);
  assert.deepEqual((await activity()).saved[0].fields, { roles: 'Frontend' });
  await db.restart();
  assert.equal((await list('B', org)).items[0].saved, true);
  await run('B', 'unsave', ref);
  assert.equal((await activity()).saved.length, 0);
  await run('B', 'saveTalent', ref);
  await run('B', 'intent', ref);
  await assert.rejects(run('B', 'intent', ref), { code: 'PT409' });
  const inbox = async () => (await run('A', 'home')).requests;
  const id = (await inbox())[0].id;
  await assert.rejects(run('D', 'respond', { org, id, decision: 'ACCEPTED' }), {
    code: '42501',
  });
  await run('A', 'respond', { org, id, decision: 'DECLINED' });
  assert.equal((await activity()).sent[0].state, 'DECLINED');
  await assert.rejects(run('B', 'intent', ref), { code: 'PT409' });
  await db.sql("UPDATE hr.intents SET created=now()-interval '1 hour'");
  await run('B', 'intent', ref);
  const pending = (await inbox()).find((x) => x.state === 'PENDING').id;
  await db.sql("UPDATE hr.intents SET expires=now()-interval '1 minute'");
  await assert.rejects(
    run('A', 'respond', { org, id: pending, decision: 'ACCEPTED' }),
    { code: '42501' },
  );
  await edit('revoke', 2);
  await assert.rejects(run('B', 'intent', { ...ref, revision: 3 }), {
    code: '42501',
  });
  assert.equal((await activity()).saved[0].contact, false);
  await edit('withdraw', 3);
  assert.equal((await activity()).saved.length, 0);
  const historic = (await activity()).sent.find((row) => row.id === id);
  assert.equal(historic.state, 'DECLINED');
  assert.deepEqual(Object.keys(historic).sort(), ['created', 'id', 'state']);
  assert.equal(
    await directory(db, actors.B, org, { action: 'detail', id: hit.id }),
    null,
  );
  await assert.rejects(run('B', 'intent', ref), { code: 'PT409' });
  await db.sql(
    "UPDATE hr.organizations SET valid_until=now()-interval '1 hour'",
  );
  await assert.rejects(list('B', org), { code: '42501' });
  await assert.rejects(activity(), { code: '42501' });
});
