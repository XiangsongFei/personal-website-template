import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { setup } from './fixture.mjs';
import { execute } from '../../scripts/s8/commands.mjs';
import { postgresRepository } from '../../scripts/s5/postgres-repository.mjs';

test('separate short TTL fixture expires against real elapsed time', async (t) => {
  const { db, ref, send, mail, org } = await setup(t);
  await db.sql(
    "ALTER TABLE hr.intents ALTER COLUMN expires SET DEFAULT clock_timestamp()+interval '4 seconds'",
  );
  const started = performance.now();
  const { id } = await send('B', 'intent', ref);
  assert.equal((await mail('A')).rows[0].state, 'PENDING');
  await wait(4200);
  const result = await mail('A');
  assert.equal(result.rows[0].state, 'EXPIRED');
  assert.equal(result.unread, 0);
  await assert.rejects(
    send('A', 'respond', { org, id, decision: 'ACCEPTED' }),
    { code: 'PT409' },
  );
  console.log(
    'natural expiry elapsed ms',
    Math.round(performance.now() - started),
  );
});
test('controlled timestamps straddle cooldown; fifth recipient request allowed, sixth denied', async (t) => {
  const { db, ref, send, mail, create, org } = await setup(t);
  const { id } = await send('B', 'intent', ref);
  await send('A', 'respond', { org, id, decision: 'DECLINED' });
  await db.sql(
    "UPDATE hr.intents SET created=clock_timestamp()-interval '595 seconds'",
  );
  await assert.rejects(send('B', 'intent', ref), { code: 'S9002' });
  await db.sql(
    "UPDATE hr.intents SET created=clock_timestamp()-interval '601 seconds'",
  );
  await send('B', 'intent', ref);
  for (const tag of ['C', 'D', 'E'])
    await send(tag, 'intent', { ...ref, org: await create(tag) });
  assert.equal((await mail('A')).rows.length, 5);
  const next = { ...ref, org: await create('F') };
  await assert.rejects(send('F', 'intent', next), { code: 'S9003' });
  await db.sql(
    `UPDATE hr.intents SET created=clock_timestamp()-interval '24 hours 1 second' WHERE id='${id}'`,
  );
  await send('F', 'intent', next);
});
test('ten real fixture sends in rolling day; concurrent attempts for last slot', async (t) => {
  const { db, ref, send, list, org } = await setup(t);
  assert.equal(await db.sql('SELECT daily_limit FROM inbox.runtime'), '10');
  await send('B', 'intent', ref);
  const refs = [];
  for (let i = 0; i < 10; i++) {
    const actor = { id: randomUUID(), sid: randomUUID() };
    await db.sql(
      `INSERT INTO site_data.sites(owner_auth_user_id) VALUES('${actor.id}');INSERT INTO hr.people(uid) VALUES('${actor.id}')`,
    );
    await postgresRepository(db).register(actor);
    const { site } = await execute(db, actor, { action: 'read' });
    const change = (action, revision, extra) =>
      execute(db, actor, {
        action,
        revision,
        request: randomUUID(),
        site,
        ...extra,
      });
    await change('save', 0, {
      draft: { values: { roles: 'Frontend' }, show: ['roles'], sources: {} },
    });
    await change('confirm', 1, { search: true, contact: true, agree: true });
    const hit = (await list('B', org)).items[0];
    refs.push({ org, id: hit.id, revision: hit.revision });
  }
  assert.equal(new Set(refs.map((r) => r.id)).size, 10);
  for (const entry of refs.slice(0, 8)) await send('B', 'intent', entry);
  const race = await Promise.allSettled(
    refs.slice(8).map((entry) => send('B', 'intent', entry)),
  );
  assert.equal(race.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(race.find((x) => x.status === 'rejected').reason.code, 'S9003');
  assert.equal(await db.sql('SELECT count(*) FROM hr.intents'), '10');
  await db.sql(
    "UPDATE hr.intents SET created=clock_timestamp()-interval '24 hours 1 second' WHERE id=(SELECT id FROM hr.intents ORDER BY created LIMIT 1)",
  );
  await send(
    'B',
    'intent',
    refs[8 + race.findIndex((x) => x.status === 'rejected')],
  );
});
for (const stop of ['block', 'settings', 'revoke', 'disable']) {
  test(
    'pending acceptance racing ' + stop + ' cannot restore contact',
    async (t) => {
      const { db, ref, send, mail, org, edit, run } = await setup(t);
      const { id } = await send('B', 'intent', ref);
      const cancel = () =>
        stop === 'disable'
          ? run('B', 'disable', { org, revision: 3 })
          : stop === 'revoke'
            ? edit('revoke', 2)
            : stop === 'settings'
              ? send('A', 'settings', { badges: true, accepting: false })
              : send('A', 'block', { org });
      const accept = () =>
        send('A', 'respond', { org, id, decision: 'ACCEPTED' });
      const [x, y] = await Promise.allSettled([cancel(), accept()]);
      assert.equal(x.status, 'fulfilled');
      if (y.status === 'rejected')
        assert.ok(['42501', 'PT409'].includes(y.reason.code));
      const state = (await mail('A')).rows[0].state;
      assert.equal(state, y.status === 'fulfilled' ? 'ACCEPTED' : 'CANCELLED');
      assert.equal(
        await db.sql("SELECT count(*) FROM hr.intents WHERE state='PENDING'"),
        '0',
      );
      await assert.rejects(accept(), (e) =>
        ['42501', 'PT409'].includes(e.code),
      );
      await assert.rejects(send('B', 'intent', ref), { code: '42501' });
      console.log(stop, state);
    },
  );
}

test('stale approval, duplicate and cancelled bookmark readback', async (t) => {
  const { run, org, ref, list } = await setup(t);
  const profile = (await run('B', 'home')).orgs[0].profile;
  await run('B', 'edit', { org, revision: 3, profile });
  await run('B', 'submit', { org, revision: 4 });
  await assert.rejects(run('R', 'approve', { org, revision: 2 }), {
    code: 'PT409',
  });
  assert.equal((await run('B', 'home')).orgs[0].status, 'PENDING');
  await run('R', 'approve', { org, revision: 5 });
  await run('B', 'saveTalent', ref);
  await assert.rejects(run('B', 'saveTalent', ref), { code: '23505' });
  assert.equal((await run('B', 'activity', { org, page: 0 })).saved.length, 1);
  await run('B', 'unsave', ref);
  assert.equal((await run('B', 'activity', { org, page: 0 })).saved.length, 0);
  assert.equal((await list('B', org)).items[0].saved, false);
});
