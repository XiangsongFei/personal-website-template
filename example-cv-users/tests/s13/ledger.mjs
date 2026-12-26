import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './fixture.mjs';
import { profile } from '../s9/fixture.mjs';
test('membership is not sold, history is preserved and ledgers are tenant scoped', async (t) => {
  const {
    db,
    org,
    run,
    sendPlatform: s,
    create,
    list,
    createTask,
    act,
  } = await setup(t);
  const other = await create('D');
  const buy = { org, plan: 'pro', planRevision: 1, human: true };
  const summary = () => s('B', 'summary', { org });
  const order = await s('B', 'order', buy);
  await s('B', 'pay', { org, id: order.id, human: true });
  const jobs = [];
  for (let i = 0; i < 5; i++) jobs.push(await createTask());
  for (const item of jobs.slice(0, 2))
    await act('B', 'confirm', { task: item.id, revision: 1, human: true });
  assert.equal((await summary()).active, 2);
  assert.equal((await summary()).ledger.length, 5);
  assert.equal((await s('D', 'summary', { org: other })).ledger.length, 0);
  assert.equal((await s('B', 'summary')).units, 0);
  await assert.rejects(s('D', 'summary', { org }), { code: '42501' });
  await s('B', 'downgrade', { org, id: order.id, human: true });
  const after = await summary();
  assert.equal(after.plan, 'free');
  assert.equal(after.active, 2);
  assert.equal(after.units, 5);
  assert.equal(after.orders[0].state, 'PAID');
  await assert.rejects(createTask(), { code: 'P0013' });
  await act('B', 'pause', { task: jobs[0].id, revision: 2 });
  await assert.rejects(act('B', 'resume', { task: jobs[0].id, revision: 3 }), {
    code: 'P0013',
  });
  assert.equal((await act('B', 'list')).length, 5);
  const again = await s('B', 'order', buy);
  await s('B', 'pay', { org, human: true, id: again.id });
  await run('B', 'edit', {
    org,
    revision: 3,
    profile: { ...profile, en: 'Updated' },
  });
  await assert.rejects(s('B', 'order', buy), { code: '42501' });
  await assert.rejects(list('B', org), { code: '42501' });
  await assert.rejects(act('B', 'list'), { code: '42501' });
  assert.equal(
    await db.sql("SELECT count(*) FROM platform.orders WHERE state='PAID'"),
    '2',
  );
  await run('B', 'submit', { org, revision: 4 });
  await assert.rejects(run('R', 'approve', { org, revision: 2 }), {
    code: 'PT409',
  });
  await run('R', 'reject', { org, revision: 5, reason: 'PRIVATE_NOTE' });
  const history = (await s('O', 'desk')).history;
  assert.ok(history.some((x) => x.operation === 'reject'));
  assert.ok(!JSON.stringify(history).includes('PRIVATE_NOTE'));
  await s('O', 'disableOrg', {
    id: org,
    revision: 6,
    human: true,
    category: 'SAFETY',
  });
  const desk = await s('O', 'desk');
  assert.equal(desk.companies.find((row) => row.id === org).status, 'DISABLED');
  assert.equal(desk.history[0].operation, 'disableOrg');
  assert.ok(!JSON.stringify(desk.history).includes('PRIVATE_NOTE'));
  await assert.rejects(db.sql('SELECT * FROM platform.audit', 's5_gateway'), {
    code: '42501',
  });
});
test('source order remains accessible behind a full page of void orders, operator notes are minimized', async (t) => {
  const { db, org, sendPlatform: s } = await setup(t);
  const buy = () =>
    s('B', 'order', { org, plan: 'enterprise', planRevision: 1, human: true });
  const { id } = await s('B', 'order', {
    org,
    plan: 'pro',
    planRevision: 1,
    human: true,
  });
  await s('B', 'pay', { org, id, human: true });
  for (let i = 0; i < 25; i++)
    await s('B', 'void', { id: (await buy()).id, org, human: true });
  const orders = (await s('B', 'summary', { org })).orders;
  assert.ok(
    orders.find(
      (x) =>
        x.current_order && x.id === id && x.quote_version === 1 && x.paid_at,
    ),
  );
  for (const op of ['freeze', 'restore'])
    await s('O', op, { tag: 'C', human: true, category: 'SAFETY' });
  assert.equal(
    (await s('O', 'desk')).history.filter((x) => x.category === 'SAFETY')
      .length,
    2,
  );
  await db.sql(
    "UPDATE hr.organizations SET valid_until=now()-interval '1 second'",
  );
  assert.equal(
    (await s('O', 'desk')).companies.find((x) => x.id === org).status,
    'EXPIRED',
  );
  await assert.rejects(s('B', 'summary', { org }), { code: '42501' });
});

test('expiry during contact creation rolls back delivery and metering together', async (t) => {
  const { act, db, ref, createTask } = await setup(t);
  const { id: task } = await createTask();
  await act('B', 'confirm', { task, revision: 1, human: true });
  await act('B', 'prepare', {
    task,
    revision: 2,
    id: ref.id,
    version: ref.revision,
    text: 'Example',
  });
  const { proposal } = await act('B', 'view', { task });
  // The fixture stalls a local delivery inside the transaction. Sequence changes
  // survive rollback and prove execution crossed the first validity check.
  await db.sql(`CREATE SEQUENCE platform.reached;
 CREATE FUNCTION platform.delay_test() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
 BEGIN PERFORM nextval('platform.reached'); PERFORM pg_sleep(1.5); RETURN NEW; END $$;
 REVOKE ALL ON FUNCTION platform.delay_test() FROM PUBLIC;
 CREATE TRIGGER delay_test AFTER INSERT ON inbox.deliveries FOR EACH ROW EXECUTE FUNCTION platform.delay_test();
 UPDATE recruiting.proposals SET expires=clock_timestamp()+interval '1 second';`);
  await assert.rejects(
    act('B', 'execute', {
      task,
      revision: 3,
      human: true,
      proposal: proposal.id,
    }),
    { code: '42501' },
  );
  assert.equal(await db.sql('SELECT is_called FROM platform.reached'), 't');
  for (const table of ['hr.intents', 'inbox.deliveries'])
    assert.equal(await db.sql('SELECT count(*) FROM ' + table), '0');
  assert.equal(
    await db.sql(
      "SELECT count(*) FROM platform.usage WHERE operation='execute'",
    ),
    '0',
  );
});
