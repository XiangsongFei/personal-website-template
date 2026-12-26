import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setup } from './fixture.mjs';
import { dispatch } from '../../scripts/s10/store.mjs';
import { failure } from '../../scripts/s8/commands.mjs';
test('bounded error categories and no contact after opt out or membership expiry', async (t) => {
  const { org, ref, send, mail, db, actors, edit } = await setup(t);
  const request = () =>
    dispatch(db, actors.B, {
      action: 'enterprise',
      payload: { action: 'intent', ...ref, request: randomUUID() },
    });
  const { id } = await request();
  await assert.rejects(request(), { status: 423, code: 'pending' });
  await send('A', 'respond', { org, id, decision: 'DECLINED' });
  await assert.rejects(request(), { status: 429, code: 'cooldown' });
  await db.sql('UPDATE inbox.runtime SET daily_limit=1');
  await assert.rejects(request(), (error) => {
    assert.equal(error.status, 429);
    assert.equal(error.code, 'daily-limit');
    return true;
  });
  const r = await request().then(
    () => assert.fail('unexpected proposal'),
    failure,
  );
  assert.deepEqual(await r.json(), { error: 'daily-limit' });
  await send('A', 'block', { org });
  await assert.rejects(request(), { code: '42501' });
  await send('A', 'unblock', { org });
  await edit('pause', 2);
  await assert.rejects(request(), { code: '42501' });
  await db.sql(
    "UPDATE hr.organizations SET valid_until=now()-interval '1 minute'",
  );
  await assert.rejects(mail('B', org), { code: '42501' });
  await assert.rejects(send('B', 'withdraw', { id, org }), { code: '42501' });
});
