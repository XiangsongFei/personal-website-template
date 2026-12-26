import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './fixture.mjs';
test('pre-membership delivery and closed S10 legacy views', async (t) => {
  const { db, actors, start, ref, org, run, mail } = await setup(t, true);
  await run('B', 'intent', ref);
  await db.sql(`DELETE FROM hr.people WHERE uid='${actors.A.id}'`);
  await start();
  assert.equal((await mail('A')).unread, 1);
  assert.equal((await run('A', 'home')).requests.length, 1);
  await db.sql(
    `INSERT INTO talent.frozen SELECT id FROM site_data.sites WHERE owner_auth_user_id='${actors.B.id}'`,
  );
  assert.deepEqual((await run('A', 'home')).requests, []);
  assert.equal((await mail('A')).unread, 0);
  await db.sql(
    'DELETE FROM talent.frozen;UPDATE inbox.runtime SET enabled=false',
  );
  assert.deepEqual((await run('A', 'home')).requests, []);
  assert.deepEqual((await run('B', 'activity', { org, page: 0 })).sent, []);
});
