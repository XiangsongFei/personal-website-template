import { fixture, facts } from './fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
async function world(t) {
  const f = await fixture(t),
    { change, post, sql } = f;
  const r = await f.account('reviewer');
  await f.open();
  await sql(
    `INSERT INTO cv_recruit.staff VALUES('${r.id}','review',now()+interval '1 hour')`,
  );
  const create = async (tag) => {
    const { org } = await change(tag, 'createOrg', { name: 'Team ' + tag });
    await change(tag, 'submitOrg', { org, revision: 1 });
    await change('reviewer', 'approve', { org, revision: 2, human: true });
    return org;
  };
  const org = await create('b');
  const a = await f.account('a');
  await change('a', 'saveDraft', {
    revision: 0,
    spec: facts,
    details: { name: 'Old name' },
  });
  const publish = (revision, named = false) =>
    change('a', 'publishCard', {
      revision,
      search: true,
      contact: true,
      agree: true,
      consentVersion: 2,
      preview: facts,
      show: [...Object.keys(facts), ...(named ? ['name'] : [])],
      disclosure: named ? { name: 'Old name' } : {},
    });
  await publish(1, true);
  const hit = (await post('b', { op: 'browse', org, page: 0 })).items[0];
  const propose = () =>
    change('b', 'propose', {
      org,
      id: hit.id,
      revision: hit.revision,
      human: true,
    });
  return { ...f, org, a, hit, publish, propose, create };
}
async function prepare(f) {
  const { org, sql, change, hit } = f;
  await sql(
    `INSERT INTO cv_recruit.limits VALUES('team:${org}',5,2,now()+interval '1 hour',1)`,
  );
  const { id: job } = await change('b', 'saveJob', {
    org,
    spec: facts,
    title: 'Reference',
    revision: 0,
  });
  const { task } = await change('b', 'newTask', {
    org,
    job,
    jobRevision: 1,
    title: 'Local',
    jd: 'Review',
  });
  await change('b', 'activate', { org, task, human: true, revision: 1 });
  const subject = { org, task, human: true, id: hit.id, version: hit.revision };
  const key = { ...subject, revision: 2, request: crypto.randomUUID() };
  const { ticket } = await change('b', 'arm', key);
  return { subject, key, ticket };
}
test('new anonymous consent cannot revive named bookmarks or identifiers in either tenant', async (t) => {
  const f = await world(t),
    { org, create, hit, post, change, publish } = f;
  const orgs = [
    ['b', org],
    ['d', await create('d')],
  ];
  for (const [tag, company] of orgs)
    await change(tag, 'star', { org: company, id: hit.id, revision: 2 });
  await change('a', 'withdraw', { revision: 2, agree: true });
  assert.equal((await post('a', { op: 'self' })).details.name, 'Old name');
  await publish(3);
  for (const [tag, company] of orgs) {
    const fresh = (await post(tag, { op: 'browse', org: company, page: 0 }))
      .items[0];
    assert.notEqual(fresh.id, hit.id);
    assert.deepEqual(fresh.disclosure, {});
    assert.equal(
      (await post(tag, { op: 'browse', org: company, page: 0, saved: true }))
        .items.length,
      0,
    );
    assert.equal(
      (
        await post(tag, {
          op: 'inspect',
          org: company,
          id: hit.id,
          revision: 4,
        })
      ).items.length,
      0,
    );
  }
  const named = (await publish(4, true)).revision;
  const shown = (await post('b', { op: 'browse', org })).items[0];
  await change('b', 'star', { org, id: shown.id, revision: named });
  await publish(named);
  const latest = (await post('b', { op: 'browse', org })).items[0];
  assert.notEqual(latest.id, shown.id);
  assert.equal(latest.saved, false);
});
test('removal from organization rollout invalidates unconsumed references, requests and invitations', async (t) => {
  const f = await world(t),
    { org, change, account, post, sql } = f;
  const people = {};
  for (const tag of ['b', 'c', 'd', 'e']) people[tag] = (await account(tag)).id;
  await sql(
    `INSERT INTO cv_recruit.cohort SELECT 9, uid FROM cv_product_private.accounts;UPDATE cv_recruit.rollout SET everyone=false WHERE stage=9`,
  );
  const { application: id } = await change('c', 'apply', { org });
  for (const tag of ['d', 'e'])
    await change(tag, 'openWindow', { human: true });
  const address = async (tag) =>
    (await post(tag, { op: 'teamInbox' })).window.ref;
  const key = await address('d');
  const invitation = await change('b', 'inviteMember', {
    org,
    id: await address('e'),
    access: 'viewer',
    human: true,
  });
  await sql(
    `DELETE FROM cv_recruit.cohort WHERE stage=9 AND account IN ('${people.c}','${people.d}','${people.e}')`,
  );
  await change(
    'b',
    'admit',
    { org, id, access: 'hr', revision: 3, human: true },
    403,
  );
  await sql(
    'INSERT INTO cv_recruit.cohort SELECT 9,uid FROM cv_product_private.accounts ON CONFLICT DO NOTHING',
  );
  await change(
    'b',
    'inviteMember',
    { org, id: key, access: 'viewer', human: true },
    403,
  );
  await change(
    'e',
    'replyMember',
    { org, id: invitation.id, decision: 'joined', human: true },
    403,
  );
  assert.equal(
    (await post('b', { op: 'members', org })).applications.length,
    0,
  );
});
test('complaint subjects and members cannot read or close a case even if assigned operations later', async (t) => {
  const f = await world(t),
    { sql, org, account, post, change, propose } = f;
  const { application: id } = await change('c', 'apply', { org });
  await change('b', 'admit', {
    org,
    id,
    revision: 3,
    access: 'viewer',
    human: true,
  });
  const { id: ref } = await propose();
  const { id: issue } = await change('a', 'report', {
    subject: 'contact',
    id: ref,
    note: 'Sensitive case note',
  });
  for (const tag of ['b', 'c']) {
    const { id: user } = await account(tag);
    await sql(
      `INSERT INTO cv_recruit.staff VALUES('${user}','operations',now()+interval '1 hour')`,
    );
    const data = await post(tag, { op: 'desk' });
    assert.equal(data.cases.length, 0);
    assert.equal(data.metrics.open, 0);
    await change(
      tag,
      'resolve',
      { id: issue, revision: 1, human: true, decision: 'closed' },
      403,
    );
  }
});
for (const type of ['s5', 'account', 'native'])
  test(
    'prior approval and pending intent cannot survive temporary ' +
      type +
      ' suspension',
    async (t) => {
      const f = await world(t),
        { a, change, sql, post, propose } = f;
      const { key, ticket, subject } = await prepare(f);
      await propose();
      if (type === 's5')
        await sql(
          `INSERT INTO cv_product_private.s5_suspended(owner_id) VALUES('${a.id}');DELETE FROM cv_product_private.s5_suspended WHERE owner_id='${a.id}'`,
        );
      if (type === 'account')
        await sql(
          `BEGIN;SELECT pg_advisory_xact_lock(3303,5);UPDATE cv_product_private.accounts SET security_hold=true WHERE uid='${a.id}';UPDATE cv_product_private.accounts SET security_hold=false WHERE uid='${a.id}';COMMIT;`,
        );
      if (type === 'native')
        await sql(
          `UPDATE auth.users SET banned_until=now()+interval '1 day' WHERE id='${a.id}';UPDATE auth.users SET banned_until=NULL WHERE id='${a.id}';`,
          true,
        );
      await change('b', 'arm', key, 409);
      await change('b', 'execute', { ...subject, ticket, revision: 3 }, 403);
      assert.equal(
        (await post('b', { op: 'sent', org: f.org }))[0].state,
        'cancelled',
      );
    },
  );
test('a slow operation cannot outlive the current service allocation', async (t) => {
  const f = await world(t),
    { sql, change } = f;
  const { ticket, subject } = await prepare(f);
  await sql(`CREATE SEQUENCE cv_recruit.attempt;
 CREATE FUNCTION cv_recruit.slow_delivery() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
 BEGIN PERFORM nextval('cv_recruit.attempt');PERFORM pg_sleep(2.1);RETURN NEW; END $$;
 REVOKE ALL ON FUNCTION cv_recruit.slow_delivery() FROM PUBLIC;
 CREATE TRIGGER deliver_slow AFTER INSERT ON cv_recruit.intents FOR EACH ROW EXECUTE FUNCTION cv_recruit.slow_delivery();
 UPDATE cv_recruit.limits SET expires=clock_timestamp()+interval '1.5 seconds';`);
  await change('b', 'execute', { ...subject, ticket, revision: 3 }, 429);
  assert.equal(await sql('SELECT is_called FROM cv_recruit.attempt'), 't');
  assert.equal(await sql('SELECT count(*) FROM cv_recruit.intents'), '0');
  assert.equal(
    await sql('SELECT count(*) FROM cv_recruit.tickets WHERE used IS NOT NULL'),
    '0',
  );
});

test('temporary owner suspension invalidates pending recruiting and team authority delegated to another member', async (t) => {
  const f = await world(t);
  const { org, sql, post, change, account, hit } = f;
  const { application } = await change('admin', 'apply', { org });
  await change('b', 'admit', {
    org,
    id: application,
    human: true,
    revision: 3,
    access: 'admin',
  });
  await change('newcomer', 'openWindow', { human: true });
  const { window } = await post('newcomer', { op: 'teamInbox' });
  const team = await change('admin', 'inviteMember', {
    org,
    id: window.ref,
    access: 'viewer',
    human: true,
  });
  const applicant = await change('another', 'apply', { org });
  await sql(
    `INSERT INTO cv_recruit.limits VALUES('team:${org}',4,1,now()+interval '1 hour',1)`,
  );
  const { id: job } = await change('admin', 'saveJob', {
    org,
    spec: facts,
    title: 'Delegated',
    revision: 0,
  });
  const { task } = await change('admin', 'newTask', {
    org,
    job,
    jobRevision: 1,
    title: 'Delegated',
    jd: 'Review',
  });
  await change('admin', 'activate', { org, task, human: true, revision: 1 });
  const input = { org, task, human: true, id: hit.id, version: hit.revision };
  const req = { ...input, revision: 2, request: crypto.randomUUID() };
  const { ticket } = await change('admin', 'arm', req);
  await change('admin', 'propose', {
    org,
    id: hit.id,
    revision: hit.revision,
    human: true,
  });
  const id = (await account('b')).id;
  await sql(
    `UPDATE cv_product_private.accounts SET security_hold=true WHERE uid='${id}'`,
  );
  await post('admin', { op: 'browse', org }, 403);
  await sql(
    `UPDATE cv_product_private.accounts SET security_hold=false WHERE uid='${id}'`,
  );
  assert.equal((await post('a', { op: 'inbox' })).rows[0].state, 'cancelled');
  await change('admin', 'arm', req, 409);
  await change('admin', 'execute', { ...input, revision: 3, ticket }, 403);
  await change(
    'newcomer',
    'replyMember',
    { org, id: team.id, decision: 'joined', human: true },
    403,
  );
  await change(
    'b',
    'admit',
    {
      org,
      id: applicant.application,
      human: true,
      access: 'viewer',
      revision: 4,
    },
    403,
  );
  assert.equal(await sql('SELECT count(*) FROM cv_recruit.usage'), '2');
  assert.equal(await sql('SELECT count(*) FROM cv_recruit.members'), '1');
});
