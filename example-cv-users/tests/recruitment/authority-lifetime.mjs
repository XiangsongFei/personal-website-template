import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, facts } from './fixture.mjs';
async function setup(t) {
  const f = await fixture(t),
    { account, sql, post, change } = f;
  await f.open();
  const r = await account('r'),
    c = await account('c'),
    s = await account('s');
  await sql(
    `INSERT INTO cv_recruit.staff VALUES('${r.id}','review',now()+interval '1 hour'),('${s.id}','operations',now()+interval '1 hour')`,
  );
  const { org } = await change('b', 'createOrg', { name: 'Test company' });
  await change('b', 'submitOrg', { org, revision: 1 });
  await change('r', 'approve', { org, revision: 2, human: true });
  const { application } = await change('c', 'apply', { org });
  await change('b', 'admit', {
    org,
    id: application,
    revision: 3,
    access: 'admin',
    human: true,
  });
  await change('d', 'openWindow', { human: true });
  const { window } = await post('d', { op: 'teamInbox' });
  const invitation = await change('c', 'inviteMember', {
    org,
    id: window.ref,
    access: 'hr',
    human: true,
  });
  await change('a', 'saveDraft', { spec: facts, revision: 0 });
  await change('a', 'publishCard', {
    revision: 1,
    agree: true,
    search: true,
    contact: true,
    preview: facts,
    show: Object.keys(facts),
    consentVersion: 1,
  });
  const [hit] = (await post('c', { op: 'browse', org })).items;
  const contact = await change('c', 'propose', {
    org,
    id: hit.id,
    revision: hit.revision,
    human: true,
  });
  return { ...f, c, s, org, invitation, contact };
}
for (const kind of ['team', 'proposal', 'return'])
  test('staff assignment retires earlier delegated ' + kind, async (t) => {
    const { sql, post, change, c, org, invitation, contact } = await setup(t);
    await sql(
      `INSERT INTO cv_recruit.staff VALUES('${c.id}','operations',now()+interval '1 hour')`,
    );
    await post('c', { op: 'browse', org }, 403);
    if (kind === 'return')
      await sql(`DELETE FROM cv_recruit.staff WHERE account='${c.id}'`);
    if (kind !== 'proposal') {
      await change(
        'd',
        'replyMember',
        { org, id: invitation.id, human: true, decision: 'joined' },
        403,
      );
      assert.deepEqual((await post('d', { op: 'teamInbox' })).invites, []);
      assert.equal(await sql('SELECT count(*) FROM cv_recruit.members'), '1');
    }
    if (kind !== 'team') {
      await change('a', 'reply', { id: contact.id, decision: 'accepted' }, 403);
      assert.equal(
        (await post('a', { op: 'inbox' })).rows[0].state,
        'cancelled',
      );
    }
  });
for (const op of ['holdOrg', 'resolve'])
  test(
    'operator expiry while queued on ' + op + ' leaves no mutation or receipt',
    async (t) => {
      const { change, sql, s, contact } = await setup(t);
      const { id } = await change('a', 'report', {
        subject: 'contact',
        id: contact.id,
      });
      await change('s', 'resolve', {
        id,
        revision: 1,
        human: true,
        decision: 'review',
      });
      const request = crypto.randomUUID();
      const locked = sql(
        `BEGIN; SELECT id FROM cv_recruit.reports WHERE id='${id}' FOR UPDATE;SELECT pg_sleep(3);COMMIT;`,
      );
      for (let i = 0; i < 20; i++) {
        if (
          (await sql(
            "SELECT count(*) FROM pg_locks WHERE relation='cv_recruit.reports'::regclass AND mode='RowShareLock'",
          )) !== '0'
        )
          break;
        await new Promise((r) => setTimeout(r, 50));
      }
      await sql(
        `UPDATE cv_recruit.staff SET expires=clock_timestamp()+interval '1400 milliseconds' WHERE account='${s.id}'`,
      );
      const start = Date.now();
      let finished = 0;
      async function queuedWhileAuthorized() {
        for (let n = 0; n < 12; n++) {
          const ok = await sql(`SELECT EXISTS(
            SELECT FROM pg_stat_activity a JOIN cv_recruit.staff s ON s.account='${s.id}'
            WHERE a.usename='authenticator' AND s.expires>clock_timestamp()
              AND cardinality(pg_blocking_pids(a.pid))>0)`);
          if (ok === 't') return;
          await new Promise((resolve) => setTimeout(resolve, 30));
        }
        assert.fail('no live operator waiting on the controlled lock');
      }
      const results = await Promise.allSettled([
        locked,
        change(
          's',
          op,
          {
            id,
            revision: 2,
            request,
            human: true,
            ...(op === 'resolve'
              ? { decision: 'closed' }
              : { reason: 'safety' }),
          },
          403,
        ).finally(() => {
          finished = Date.now();
        }),
        queuedWhileAuthorized(),
      ]);
      for (const r of results) if (r.status === 'rejected') throw r.reason;
      assert.ok(Date.now() - start > 1400);
      assert.ok(finished - start > 1400);
      assert.equal(
        await sql('SELECT state,rev FROM cv_recruit.reports'),
        'review|2',
      );
      assert.equal(
        await sql('SELECT count(*) FROM cv_recruit.restrictions'),
        '0',
      );
      assert.equal(
        await sql(
          `SELECT count(*) FROM cv_recruit.receipts WHERE request='${request}'`,
        ),
        '0',
      );
    },
  );
