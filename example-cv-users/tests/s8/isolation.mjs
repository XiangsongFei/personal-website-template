import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { database, owner } from '../../scripts/s8/database.mjs';
import { execute } from '../../scripts/s8/commands.mjs';
import { postgresRepository } from '../../scripts/s5/postgres-repository.mjs';
import { review } from '../../lib/talent/model.ts';
const draft = {
  values: { name: 'Secret', roles: 'Frontend', summary: 'Private note' },
  show: ['roles'],
  sources: {},
};
test('anonymous, contact and input allowlists', async () => {
  assert.equal(review(draft), null);
  assert.equal(review({ ...draft, show: ['roles', 'summary'] }), 'anonymous');
  assert.equal(
    review({ ...draft, show: ['title'], values: { title: 'Secret' } }),
    'anonymous',
  );
  for (const summary of [
    'a@b.com',
    '123-456-7890',
    'www.example.com',
    '微信 abc',
    '＠abc',
  ]) {
    assert.equal(
      review({
        ...draft,
        show: ['name', 'summary', 'roles'],
        values: { ...draft.values, summary },
      }),
      'privacy',
    );
  }
  await assert.rejects(
    execute(null, null, {
      action: 'save',
      site: randomUUID(),
      request: randomUUID(),
      revision: 0,
      draft: { ...draft, values: { email: 'test' } },
    }),
    { status: 400 },
  );
});
test('A/B/C, frozen, expired, concurrency, replay and consent lifecycle', async (t) => {
  const [a, b, c] = Array.from({ length: 3 }, () => ({
    id: randomUUID(),
    sid: randomUUID(),
  }));
  const db = await database([a.id, b.id]);
  t.after(() => db.close());
  await db.sql(
    `INSERT INTO site_data.sites(owner_auth_user_id) VALUES ('${c.id}');UPDATE talent.runtime SET enabled=true`,
  );
  const repo = postgresRepository(db);
  for (const user of [a, b, c]) await repo.register(user);
  const read = (u) => owner(db, u, { action: 'read' });
  const { site } = await read(a);
  const call = (cmd) => execute(db, a, cmd);
  const op = (action, revision, extra = {}) => ({
    site,
    action,
    revision,
    request: randomUUID(),
    ...extra,
  });
  const count = () =>
    db.sql('select count(id) from talent.projection', 's8_search');
  assert.equal(await count(), '0');
  const save = op('save', 0, { draft });
  await assert.rejects(execute(db, b, save), { code: '42501' });
  await assert.rejects(execute(db, b, { action: 'sources', site }), {
    code: '42501',
  });
  assert.deepEqual(await call(save), await call(save));
  await assert.rejects(call({ ...save, revision: 1 }), { code: 'PT409' });
  assert.equal((await read(b)).draft, null);
  assert.equal((await read(c)).status, 'NOT_JOINED');
  const consent = { agree: true, search: true, contact: true };
  await assert.rejects(call(op('confirm', 1, { ...consent, agree: false })), {
    status: 400,
  });
  await call(op('confirm', 1, consent));
  const visible = async () =>
    JSON.parse(
      await db.sql('SELECT fields FROM talent.projection', 's8_search'),
    );
  assert.deepEqual(await visible(), { roles: 'Frontend' });
  const change = () =>
    call(op('save', 2, { draft: { ...draft, values: { roles: 'Backend' } } }));
  const results = await Promise.allSettled([change(), change()]);
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(
    results.find((x) => x.status === 'rejected').reason.code,
    'PT409',
  );
  await call(op('revoke', 3));
  assert.deepEqual(await visible(), { roles: 'Frontend' });
  assert.equal((await read(a)).contact, false);
  await db.sql(`INSERT INTO talent.frozen VALUES ('${site}')`);
  await assert.rejects(read(a), { code: '42501' });
  assert.equal(await count(), '0');
  await db.sql('DELETE FROM talent.frozen');
  await call(op('pause', 4));
  assert.equal(await count(), '0');
  await call(op('confirm', 5, consent));
  assert.deepEqual(await visible(), { roles: 'Backend' });
  await call(op('withdraw', 6));
  assert.equal(await count(), '0');
  await call(op('confirm', 7, { ...consent, search: false }));
  assert.equal(await count(), '0');
  await db.restart();
  assert.equal((await read(a)).revision, 8);
  await db.sql(
    "UPDATE site_private.local_sessions SET expires_at=now()-interval '1 day'",
  );
  await assert.rejects(read(a), { code: '42501' });
});
