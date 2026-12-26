import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './fixture.mjs';
test('daily organization cap, recipient cap across organizations, legacy enforcement and consent invalidation', async (t) => {
  const { org, db, create, send, ref, mail, run, edit } = await setup(t);
  await db.sql('UPDATE inbox.runtime SET daily_limit=1');
  const { id } = await run('B', 'intent', ref);
  await send('A', 'respond', { id, org, decision: 'IGNORED' });
  await db.sql("UPDATE hr.intents SET created=now()-interval '1 hour'");
  await assert.rejects(send('B', 'intent', ref), { code: 'S9003' });
  for (const tag of ['C', 'D', 'E', 'F'])
    await send(tag, 'intent', { ...ref, org: await create(tag) });
  const next = await create('B');
  await assert.rejects(run('B', 'intent', { ...ref, org: next }), {
    code: 'S9003',
  });
  assert.equal((await mail('A')).unread, 4);
  await edit('revoke', 2);
  assert.equal((await mail('A')).unread, 0);
  assert.ok((await mail('A')).rows.every((x) => x.state !== 'PENDING'));
  await assert.rejects(
    send('B', 'intent', { ...ref, org: next, revision: 3 }),
    { code: '42501' },
  );
  await db.sql('UPDATE inbox.runtime SET enabled=false');
  await assert.rejects(mail('A'), { code: '42501' });
  await assert.rejects(run('B', 'intent', ref), { code: '42501' });
});
