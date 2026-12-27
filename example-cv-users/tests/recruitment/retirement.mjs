import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, facts } from './fixture.mjs';
import { envelope } from './native.mjs';
import {
  shutdown,
  stopStage,
  upgradeFromFirst,
} from '../../scripts/recruitment/install.mjs';

const stop = (n, g = 2) =>
  "SET ecv.recruit_stop='v70-stop';\n" + stopStage(n, g);
test('shutdown input is a bounded version, never arbitrary text', () => {
  for (const stage of [7, 14, NaN, null, '8', '10;'])
    assert.throws(() => stopStage(stage, 1), RangeError);
  for (const v of [0, -3, 1.5, Number.MAX_VALUE, undefined, '4'])
    assert.throws(() => stopStage(8, v), RangeError);
});
test('reverse cutover preserves the private workspace, receipt log, job, task and consent through a cold restart', async (t) => {
  const f = await fixture(t),
    { account, change, post, sql } = f;
  await assert.rejects(
    sql(
      "SET ecv.recruit_upgrade='closed-first-to-second';" + upgradeFromFirst(),
    ),
    { code: '42501' },
  );
  await f.open();
  const a = await account('a'),
    r = await account('r');
  await sql(
    `INSERT INTO cv_recruit.staff VALUES('${r.id}','review',now()+interval '1 hour')`,
  );
  const { org } = await change('b', 'createOrg', { name: 'Withdrawal check' });
  await change('b', 'submitOrg', { org, revision: 1 });
  await change('r', 'approve', { org, human: true, revision: 2 });
  await sql(
    `INSERT INTO cv_recruit.limits VALUES('team:${org}',5,2,now()+interval '1 hour',1)`,
  );
  await change('a', 'saveDraft', { spec: facts, revision: 0 });
  await change('a', 'publishCard', {
    preview: facts,
    revision: 1,
    contact: true,
    consentVersion: 1,
    search: true,
    agree: true,
    show: Object.keys(facts),
  });
  const { id: job } = await change('b', 'saveJob', {
    org,
    title: 'Reference',
    spec: facts,
    revision: 0,
  });
  const { task } = await change('b', 'newTask', {
    org,
    title: 'Manual',
    job,
    jobRevision: 1,
    jd: 'Human review',
  });
  await change('b', 'activate', { org, task, human: true, revision: 1 });
  const hit = (
    await post('b', { op: 'match', org, job, jobRevision: 1, page: 0 })
  ).items[0];
  const input = { org, task, human: true, id: hit.id, version: hit.revision };
  const { ticket } = await change('b', 'arm', { ...input, revision: 2 });
  await change('b', 'propose', {
    org,
    id: hit.id,
    revision: hit.revision,
    human: true,
  });
  await change('c', 'apply', { org });
  await change('d', 'openWindow', { human: true });
  await change('b', 'inviteMember', {
    org,
    id: (await post('d', { op: 'teamInbox' })).window.ref,
    human: true,
    access: 'hr',
  });
  const snapshot = async () =>
    sql(`SELECT encode(sha256(convert_to(jsonb_build_array(
   (SELECT jsonb_agg(to_jsonb(x) ORDER BY actor,request) FROM cv_recruit.receipts x),
   (SELECT jsonb_agg(to_jsonb(x) ORDER BY request) FROM cv_recruit.usage x),
   (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM cv_recruit.tasks x),
   (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM cv_recruit.jobs x),
   (SELECT jsonb_agg(to_jsonb(x) ORDER BY account,rev) FROM cv_recruit.consents x),
   (SELECT jsonb_agg(to_jsonb(x) ORDER BY account) FROM cv_recruit.drafts x),
   (SELECT jsonb_agg(to_jsonb(x) ORDER BY site_id) FROM cv_product_private.workspaces x)
   )::text,'UTF8')),'hex')`);
  const check = await snapshot();
  const modules = async () => (await post('a', { op: 'modules' })).stages;
  const unaffected = async () => {
    const output = await f.wire(
      '/rpc/ecv_account_text_v1',
      'POST',
      await envelope(f, a, 'get_my_site'),
      a.token,
    );
    assert.equal(output.status, 200);
    assert.equal(output.body.site.id, a.site);
  };
  await assert.rejects(sql(stopStage(13, 2)), { code: '42501' });
  await assert.rejects(sql(stop(13, 1)), { code: 'PT409' });
  await assert.rejects(
    sql(stop(13).replace('COMMIT;', 'SELECT 1/0; COMMIT;')),
    { code: '22012' },
  );
  const stages = [8, 9, 10, 11, 12, 13];
  assert.deepEqual(await modules(), stages);
  const checks = {
    13: ['b', { op: 'usage', org }],
    12: ['b', { op: 'tasks', org }],
    11: ['b', { op: 'jobs', org }],
    10: ['a', { op: 'inbox' }],
    9: ['b', { op: 'organizations' }],
    8: ['a', { op: 'self' }],
  };
  while (stages.length) {
    const n = stages.pop();
    const [tag, read] = checks[n];
    await post(tag, read);
    await sql(stop(n));
    await post(tag, read, 403);
    assert.deepEqual(await modules(), stages);
    await assert.rejects(sql(stop(n)), { code: 'PT409' });
    if (n === 12)
      await change('b', 'execute', { ...input, ticket, revision: 3 }, 403);
    if (n === 10) {
      assert.equal(
        await sql(
          "SELECT count(*) FROM cv_recruit.intents WHERE state='cancelled'",
        ),
        '1',
      );
      assert.equal(
        (await post('b', { op: 'browse', org })).items[0].contact,
        false,
      );
    }
    if (n === 9)
      assert.equal(
        await sql(
          "SELECT (SELECT count(*) FROM cv_recruit.membership_requests WHERE expires>now())+(SELECT count(*) FROM cv_recruit.team_invites WHERE state='pending')+(SELECT count(*) FROM cv_recruit.invite_windows WHERE expires>now())",
        ),
        '0',
      );
    await unaffected();
    assert.equal(await snapshot(), check);
  }
  await sql("SET ecv.recruit_stop='v70-stop';" + shutdown());
  await f.restart();
  await post('a', { op: 'modules' }, 403);
  await unaffected();
  assert.equal(await snapshot(), check);
  assert.equal(
    await sql('SELECT count(*) FROM cv_recruit.tickets WHERE used IS NOT NULL'),
    '0',
  );
  assert.equal(
    await sql(
      "SELECT count(*) FROM pg_trigger WHERE tgname='ecv_owner_credential_changed' AND tgenabled='O'",
    ),
    '1',
  );
});

test('read-only event inventory distinguishes attach privilege from actual rollback ownership', async (t) => {
  const { stack } = await import('./stack.mjs');
  const { baseMigration, prerequisite, reviewedEvents } =
    await import('./fixture.mjs');
  const { eventReadiness } =
    await import('../../scripts/recruitment/install.mjs');
  const { sql } = await stack(t, {
    beforeRest: async ({ sql }) => {
      await prerequisite(sql);
      await sql(baseMigration);
    },
  });
  const before = JSON.parse(await sql(eventReadiness()));
  assert.deepEqual(before, {
    allStagesClosed: true,
    sameRole: true,
    encrypted: true,
    baseline: true,
    attachmentPrivilege: true,
    reversibleBySameRole: false,
    alreadyAttached: false,
  });
  // Only this sealed, disposable fixture can be discarded wholesale. A real
  // service with the same preflight result must not install the events.
  await sql(reviewedEvents);
  const after = JSON.parse(await sql(eventReadiness()));
  assert.deepEqual(after, { ...before, alreadyAttached: true });
});

test('only the exact closed listener set can retire, even without ownership of Auth', async (t) => {
  const { detachEvents } = await import('../../scripts/recruitment/install.mjs');
  const { reviewedEvents } = await import('./fixture.mjs');
  const { sql, open, post } = await fixture(t);
  const stopAll = "SET ecv.recruit_stop='v70-stop';" + shutdown();
  const retire = "SET ecv.recruit_detach='closed-events-v1';" + detachEvents();
  const hooks = () => sql("SELECT count(*) FROM pg_trigger WHERE tgname LIKE 'recruit_%'");
  const original = () => sql("SELECT pg_get_triggerdef(oid) FROM pg_trigger WHERE tgname='ecv_owner_credential_changed' AND tgenabled='O'");
  const before = await original();
  assert.ok(before);
  await assert.rejects(sql('DROP TRIGGER recruit_identity ON auth.users'), { code: '42501' });
  await open();
  await post('a', { op: 'self' });
  await assert.rejects(sql(retire), { code: '42501' });
  await sql("CREATE OR REPLACE TRIGGER recruit_access AFTER UPDATE OF enabled ON cv_product_private.accounts FOR EACH ROW EXECUTE FUNCTION cv_recruit.retire_pending()");
  await post('a', { op: 'self' }, 403);
  await sql(stopAll);
  await assert.rejects(sql(retire), { code: '42501' });
  const restore = reviewedEvents.slice(reviewedEvents.indexOf('CREATE TRIGGER recruit_access'), reviewedEvents.indexOf('CREATE TRIGGER recruit_identity'));
  await sql(restore.replace('CREATE TRIGGER', 'CREATE OR REPLACE TRIGGER'));
  await sql('CREATE TRIGGER other_listener AFTER UPDATE ON cv_product_private.accounts FOR EACH ROW EXECUTE FUNCTION cv_recruit.retire_pending()');
  await assert.rejects(sql(retire), { code: '42501' });
  await sql('DROP TRIGGER other_listener ON cv_product_private.accounts');
  await assert.rejects(sql(detachEvents()), { code: '42501' });
  assert.equal(await hooks(), '3');
  await sql(retire);
  assert.equal(await hooks(), '0');
  assert.equal(await original(), before);
  await assert.rejects(sql(retire), { code: '42501' });
  await sql(reviewedEvents);
  assert.equal(await hooks(), '3');
  assert.equal(await original(), before);
  await post('a', { op: 'self' }, 403);
});
