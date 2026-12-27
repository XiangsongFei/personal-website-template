import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixture.mjs';
test('application reference survives refresh only for applicant until decision, with a separate member reference', async (t) => {
  const { open, change, sql, account, post } = await fixture(t);
  await open();
  const r = await account('r');
  await sql(
    `INSERT INTO cv_recruit.staff VALUES('${r.id}','review',now()+interval '1 hour')`,
  );
  const { org } = await change('b', 'createOrg', { name: 'Team' });
  await change('b', 'submitOrg', { org, revision: 1 });
  await change('r', 'approve', { org, revision: 2, human: true });
  const { application } = await change('c', 'apply', { org });
  await change('c', 'apply', { org }, 409);
  const pending = async (tag) =>
    (await post(tag, { op: 'teamInbox' })).applications;
  assert.deepEqual(await pending('d'), []);
  assert.equal((await pending('c'))[0].id, application);
  await change('b', 'admit', {
    org,
    id: application,
    revision: 3,
    access: 'hr',
    human: true,
  });
  assert.deepEqual(await pending('c'), []);
  const member = (await post('b', { op: 'members', org })).members[0];
  const [mine] = await post('c', { op: 'organizations' });
  assert.equal(mine.memberRef, member.id);
  assert.notEqual(mine.memberRef, (await account('c')).id);
  await change('b', 'remove', { org, id: member.id, revision: 4, human: true });
  assert.deepEqual(await post('c', { op: 'organizations' }), []);
  await change('c', 'apply', { org });
  await sql(
    "UPDATE cv_recruit.membership_requests SET expires=now()-interval '1 second'",
  );
  assert.deepEqual(await pending('c'), []);
});
test('large multi-organization profiles are bounded and only current membership is returned', async (t) => {
  const f = await fixture(t);
  await f.open();
  const admin = await f.account('owner'),
    member = await f.account('hr');
  await f.sql(`WITH companies AS (
   INSERT INTO cv_recruit.orgs(owner_id,label,state,expires,profile)
   SELECT '${admin.id}', 'Team '||i,'approved',now()+interval '1 hour',jsonb_build_object('about',repeat('地',400)) FROM generate_series(1,120)i RETURNING id)
 INSERT INTO cv_recruit.members(org,account,access) SELECT id,'${member.id}','hr' FROM companies`);
  const found = new Set();
  for (let page = 0; page < 10; page++) {
    const data = await f.post('hr', { op: 'organizations', page });
    assert.equal(data.length, page === 9 ? 12 : 13);
    for (const row of data.slice(0, 12)) found.add(row.org);
  }
  assert.equal(found.size, 120);
});
test('review or operations assignment removes delegated profile visibility', async (t) => {
  const { sql, open, post, account } = await fixture(t);
  await open();
  const owner = await account('base'),
    delegate = await account('delegate');
  await sql(
    `WITH firm AS (INSERT INTO cv_recruit.orgs(owner_id,label,state,expires,profile) VALUES('${owner.id}','Internal org','approved',now()+interval '1 day','{"about":"Internal context"}') RETURNING id) INSERT INTO cv_recruit.members(org,account,access) SELECT id,'${delegate.id}','admin' FROM firm`,
  );
  assert.equal(
    (await post('delegate', { op: 'organizations' }))[0].profile.about,
    'Internal context',
  );
  await sql(
    `INSERT INTO cv_recruit.staff VALUES('${delegate.id}','review',now()+interval '2 hours')`,
  );
  assert.deepEqual(await post('delegate', { op: 'organizations' }), []);
});
test('an operational hold never impersonates verification expiry', async (t) => {
  const { account, sql, open, post } = await fixture(t);
  await open();
  const owner = await account('owner'),
    r = await account('operator');
  await sql(`WITH firm AS (INSERT INTO cv_recruit.orgs(owner_id,label,state,expires) VALUES('${owner.id}','Team','approved',now()+interval '1 day') RETURNING id),
 c AS (INSERT INTO cv_recruit.reports(author,subject) VALUES('${owner.id}','company') RETURNING id)
 INSERT INTO cv_recruit.restrictions(report,authority,org,reason) SELECT c.id,'${r.id}',firm.id,'verification' FROM c,firm`);
  const firms = () => post('owner', { op: 'organizations' });
  assert.equal((await firms())[0].state, 'unavailable');
  await sql('UPDATE cv_recruit.restrictions SET released=now()');
  assert.equal((await firms())[0].state, 'approved');
  await sql("UPDATE cv_recruit.orgs SET expires=now()-interval '1 second'");
  assert.equal((await firms())[0].state, 'expired');
});
