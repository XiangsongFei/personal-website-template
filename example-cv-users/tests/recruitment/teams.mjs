import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, facts } from './fixture.mjs';

async function setup(t) {
  const f = await fixture(t),
    { post, change, account, sql, open } = f;
  await open();
  const reviewer = await account('r'),
    operator = await account('o');
  await sql(
    `INSERT INTO cv_recruit.staff VALUES('${reviewer.id}','review',now()+interval '1 hour'),('${operator.id}','operations',now()+interval '1 hour')`,
  );
  const { org } = await change('b', 'createOrg', { name: 'Team' });
  await change('b', 'submitOrg', { org, revision: 1 });
  await post('b', { op: 'browse', org }, 403);
  await post('b', { op: 'usage', org }, 403);
  for (const who of ['b', 'o'])
    await change(who, 'approve', { org, revision: 2, human: true }, 403);
  await change('r', 'reject', {
    org,
    revision: 2,
    human: true,
    reason: 'Sector',
  });
  assert.equal((await post('b', { op: 'organizations' }))[0].reason, 'Sector');
  await change('b', 'editOrg', { org, name: 'Team revised', revision: 3 });
  await change('b', 'submitOrg', { org, revision: 4 });
  await change('r', 'approve', { org, revision: 2, human: true }, 409);
  await change('r', 'approve', { org, revision: 5, human: true });
  return { ...f, org };
}
async function publish(
  f,
  tag = 'a',
  show = ['skills', 'roles'],
  skills = facts.skills,
) {
  const { post, change } = f;
  const before = await post(tag, { op: 'self' });
  const { revision } = await change(tag, 'saveDraft', {
    spec: { ...facts, skills },
    revision: before.revision,
  });
  await change(tag, 'publishCard', {
    revision,
    search: true,
    contact: true,
    consentVersion: 1,
    agree: true,
    show,
    preview: {
      skills: show.includes('skills') ? skills : [],
      roles: ['frontend'],
      years: null,
      type: [],
      cities: [],
    },
  });
}
async function add(f, tag, access) {
  const { org, post, change } = f;
  const { application: id } = await change(tag, 'apply', { org });
  const revision = (await post('b', { op: 'organizations' }))[0].revision;
  await change('b', 'admit', { id, org, access, revision, human: true });
}
test('organization, member changes, blocked contact, limited receipts and operator separation', async (t) => {
  const f = await setup(t),
    { org, change, post, sql } = f;
  await publish(f);
  await add(f, 'c', 'hr');
  await add(f, 'd', 'viewer');
  const hit = (await post('c', { op: 'browse', org })).items[0];
  assert.ok(hit.contact);
  assert.deepEqual(hit.facts.cities, []);
  const card = { org, id: hit.id, revision: hit.revision };
  assert.equal(
    (await post('d', { op: 'browse', org })).items[0].contact,
    false,
  );
  await change('d', 'star', card, 403);
  const key = crypto.randomUUID();
  await change('c', 'star', { ...card, request: key });
  await change('c', 'star', { ...card, request: key });
  await post('o', { op: 'browse', org }, 403);
  const { id } = await change('c', 'propose', { ...card, human: true });
  await change('c', 'propose', { ...card, human: true }, 409);
  assert.equal((await post('a', { op: 'inbox' })).unread, 1);
  await change('a', 'reply', { id, decision: 'declined' });
  const sent = await post('c', { op: 'sent', org });
  assert.equal(sent[0].state, 'declined');
  assert.deepEqual(Object.keys(sent[0]).sort(), ['created', 'id', 'state']);
  await change('a', 'block', { org });
  await change('c', 'propose', { ...card, human: true }, 403);
  await change('a', 'unblock', { org });
  await change('c', 'propose', { ...card, human: true }, 429);
  await change('a', 'withdraw', { agree: true, revision: 2 });
  assert.deepEqual(
    (await post('c', { op: 'browse', org, saved: true })).items,
    [],
  );
  assert.deepEqual((await post('c', { op: 'inspect', ...card })).items, []);
  const m = (await post('b', { op: 'members', org })).members.find(
    (v) => v.access === 'hr',
  );
  await change('b', 'remove', { id: m.id, org, revision: 8, human: true });
  await post('c', { op: 'browse', org }, 403);
  await change('c', 'star', { ...card, request: key }, 403);
  await change('b', 'disableOrg', { org, revision: 9, human: true });
  await post('b', { op: 'browse', org }, 403);
  const issue = await change('a', 'report', { subject: 'company' });
  await post('r', { op: 'desk' }, 403);
  await change('o', 'resolve', {
    id: issue.id,
    revision: 1,
    decision: 'closed',
    human: true,
  });
  assert.equal((await post('a', { op: 'reports' }))[0].state, 'closed');
  assert.equal(await sql('SELECT count(*) FROM cv_recruit.intents'), '1');
});
test('current consent only, implicit AND, explicit OR and no hidden evidence', async (t) => {
  const f = await setup(t),
    { org, post, change } = f;
  await publish(f, 'a', ['roles', 'skills'], ['react']);
  await publish(f, 'c', ['roles', 'skills'], ['sql']);
  await publish(f, 'd');
  await publish(f, 'e', ['roles']);
  const spec = { ...facts, cities: [], type: [], years: null };
  const { id: job } = await change('b', 'saveJob', {
    org,
    spec,
    title: 'Internal',
    revision: 0,
  });
  const search = { op: 'match', org, job, jobRevision: 1, page: 0 };
  assert.equal((await post('b', search)).items.length, 1);
  await change('b', 'saveJob', {
    org,
    spec: { ...spec, skillMode: 'any' },
    title: 'Any',
    revision: 1,
    id: job,
  });
  await post('b', search, 409);
  assert.equal(
    (await post('b', { ...search, jobRevision: 2 })).items.length,
    3,
  );
  assert.deepEqual(
    (await post('e', { op: 'compare', spec })).current.skills,
    [],
  );
  await change('d', 'pause', { revision: 2 });
  assert.equal(
    (await post('b', { ...search, jobRevision: 2 })).items.length,
    2,
  );
  await post('b', { op: 'browse', org, spec: { ...spec, age: 42 } }, 400);
});
test('explicit capacity, scoped approval, revocation, replay, restart and single execution', async (t) => {
  const f = await setup(t),
    { org, post, change, sql } = f;
  await add(f, 'c', 'hr');
  await publish(f);
  const { id: job } = await change('c', 'saveJob', {
    org,
    spec: facts,
    title: 'Review',
    revision: 0,
  });
  const start = { org, job, jobRevision: 1, title: 'Team', jd: 'Draft' };
  await change('c', 'newTask', start, 429);
  await sql(
    `INSERT INTO cv_recruit.limits VALUES('team:${org}',3,1,now()+interval '1 hour',1)`,
  );
  const { task } = await change('c', 'newTask', start);
  await post('d', { op: 'tasks', org }, 403);
  await change('c', 'activate', { task, org, revision: 1, human: false }, 400);
  await change('c', 'activate', { task, org, revision: 1, human: true });
  const hit = (await post('c', { op: 'browse', org })).items[0];
  const who = { org, task, id: hit.id, version: hit.revision, human: true };
  const first = await change('c', 'arm', { ...who, revision: 2 });
  await change('a', 'preferences', { accepting: false, badge: true });
  await change('a', 'preferences', { accepting: true, badge: true });
  await change(
    'c',
    'execute',
    { ...who, revision: 3, ticket: first.ticket },
    403,
  );
  const last = await change('c', 'arm', { ...who, revision: 3 });
  const args = {
    ...who,
    revision: 4,
    ticket: last.ticket,
    request: crypto.randomUUID(),
  };
  const create = () => change('c', 'execute', args);
  const [a, b] = await Promise.all([create(), create()]);
  const detail = await post('c', { op: 'taskDetail', org, task, revision: 5 });
  assert.deepEqual(detail.responses, { pending: 1 });
  assert.equal(detail.history.length, 5);
  assert.equal(detail.history[0].action, 'execute');
  assert.doesNotMatch(
    JSON.stringify(detail),
    /ticket|handle|actor|email|contactable/,
  );
  await post('d', { op: 'taskDetail', org, task, revision: 5 }, 403);
  assert.deepEqual(a, b);
  assert.equal(await sql('SELECT count(*) FROM cv_recruit.intents'), '1');
  assert.equal((await post('b', { op: 'usage', org })).used, 3);
  assert.equal((await post('b', { op: 'usage' })).used, 0);
  assert.equal((await post('a', { op: 'inbox' })).unread, 1);
  await f.restart();
  assert.equal(
    (await post('c', { op: 'receipt', request: args.request })).recorded,
    true,
  );
  assert.equal(await sql('SELECT count(*) FROM cv_recruit.intents'), '1');
  await sql(
    'UPDATE cv_recruit.rollout SET enabled=false,generation=generation+1 WHERE stage=13',
  );
  await post('b', { op: 'usage', org }, 403);
  await change('c', 'stopTask', { org, task, revision: 5 });
  await change('c', 'cancelTask', { org, task, revision: 6, human: true });
});

test('individual cohort gates apply to both sides and old tickets never revive', async (t) => {
  const f = await setup(t),
    { sql, post, org, account, change } = f;
  await publish(f);
  const c = (await post('b', { op: 'browse', org })).items[0];
  const a = await account('a'),
    b = await account('b');
  const arg = { org, id: c.id, revision: c.revision, human: true };
  await sql(
    `INSERT INTO cv_recruit.cohort VALUES(8,'${a.id}'); UPDATE cv_recruit.rollout SET everyone=false WHERE stage=8`,
  );
  await change('b', 'propose', arg, 403);
  await sql(
    `INSERT INTO cv_recruit.cohort VALUES(8,'${b.id}');INSERT INTO cv_recruit.limits VALUES('team:${org}',5,1,now()+interval '1 hour',1)`,
  );
  const { id: job } = await change('b', 'saveJob', {
    org,
    spec: facts,
    title: 'A',
    revision: 0,
  });
  const { task } = await change('b', 'newTask', {
    org,
    job,
    jobRevision: 1,
    title: 'Sample',
    jd: '需'.repeat(3900),
  });
  assert.ok(!Object.hasOwn((await post('b', { op: 'tasks', org }))[0], 'jd'));
  await change('b', 'activate', { org, task, revision: 1, human: true });
  const arm = {
    org,
    task,
    id: c.id,
    version: c.revision,
    human: true,
    revision: 2,
    request: crypto.randomUUID(),
  };
  const receipt = await change('b', 'arm', arm);
  assert.deepEqual(await change('b', 'arm', arm), receipt);
  await sql(
    'UPDATE cv_recruit.rollout SET enabled=false WHERE stage=8;UPDATE cv_recruit.rollout SET enabled=true WHERE stage=8',
  );
  await change('b', 'arm', arm, 409);
  await change(
    'b',
    'execute',
    {
      ...arm,
      request: crypto.randomUUID(),
      ticket: receipt.ticket,
      revision: 3,
    },
    403,
  );
  await change('b', 'propose', arg);
  await sql(
    `INSERT INTO cv_recruit.cohort VALUES(10,'${b.id}'); UPDATE cv_recruit.rollout SET everyone=false WHERE stage=10`,
  );
  assert.equal((await post('b', { op: 'sent', org }))[0].state, 'cancelled');
});
test('removing one rollout member permanently invalidates contact tickets and pending proposals', async (t) => {
  const f = await setup(t),
    { post, change, sql, org, account } = f;
  const a = await account('a'),
    b = await account('b');
  await publish(f);
  await sql(`INSERT INTO cv_recruit.cohort VALUES(8,'${a.id}'),(8,'${b.id}'); UPDATE cv_recruit.rollout SET everyone=false WHERE stage=8;
 INSERT INTO cv_recruit.limits VALUES('team:${org}',4,1,now()+interval '1 hour',1)`);
  const hit = (await post('b', { op: 'browse', org })).items[0];
  const { id: job } = await change('b', 'saveJob', {
    org,
    title: 'Group',
    spec: facts,
    revision: 0,
  });
  const { task } = await change('b', 'newTask', {
    org,
    job,
    jobRevision: 1,
    title: 'Group',
    jd: 'Local',
  });
  await change('b', 'activate', { org, task, revision: 1, human: true });
  const person = { org, task, id: hit.id, version: hit.revision, human: true };
  const r = await change('b', 'arm', { ...person, revision: 2 });
  const temporarilyRemove = async (user) =>
    sql(
      `DELETE FROM cv_recruit.cohort WHERE stage=8 AND account='${user.id}';INSERT INTO cv_recruit.cohort VALUES(8,'${user.id}')`,
    );
  await temporarilyRemove(a);
  await change(
    'b',
    'execute',
    { ...person, revision: 3, ticket: r.ticket },
    403,
  );
  const { id } = await change('b', 'propose', {
    org,
    id: hit.id,
    revision: hit.revision,
    human: true,
  });
  await temporarilyRemove(b);
  assert.equal((await post('a', { op: 'inbox' })).rows[0].state, 'cancelled');
  await change('a', 'reply', { id, decision: 'accepted' }, 403);
});
test('request lookup follows original applicant, operator, owner or recipient and never replays data', async (t) => {
  const f = await setup(t),
    { post, change, org } = f;
  async function verify(tag, op, params) {
    const request = crypto.randomUUID();
    await change(tag, op, { ...params, request });
    const ack = await post(tag, { op: 'receipt', request });
    assert.deepEqual(Object.keys(ack).sort(), ['at', 'operation', 'recorded']);
    assert.equal(ack.operation, op);
    await post('other', { op: 'receipt', request }, 403);
  }
  await verify('c', 'apply', { org });
  await publish(f);
  const card = (await post('b', { op: 'browse', org })).items[0];
  await change('b', 'propose', {
    org,
    id: card.id,
    revision: card.revision,
    human: true,
  });
  await verify('a', 'block', { org });
  await verify('a', 'unblock', { org });
  await verify('b', 'editOrg', { org, revision: 6, name: 'Updated' });
  await verify('b', 'submitOrg', { org, revision: 7 });
  await verify('r', 'approve', { org, revision: 8, human: true });
  await verify('b', 'disableOrg', { org, revision: 9, human: true });
});

test('search, lookahead, saved filters and inspection require the same active per-candidate stage grant', async (t) => {
  const f = await setup(t);
  const { sql, post, org, account, change } = f;
  const b = await account('b');
  const people = [];
  for (let i = 0; i < 12; i++) {
    const tag = 'viewer-boundary-' + i,
      a = await account(tag);
    const spec = { ...facts, years: i };
    await change(tag, 'saveDraft', { spec, revision: 0 });
    await change(tag, 'publishCard', {
      consentVersion: 1,
      show: Object.keys(spec),
      preview: spec,
      revision: 1,
      agree: true,
      search: true,
      contact: true,
    });
    people.push(a.id);
  }
  const load = (more = {}) =>
    post('b', { op: 'browse', org, page: 0, ...more });
  const initial = await load();
  assert.equal(initial.more, true);
  const hidden = initial.items[0];
  const target = { org, id: hidden.id, revision: hidden.revision };
  await change('b', 'star', target);
  const { id: job } = await change('b', 'saveJob', {
    org,
    title: 'Scope check',
    revision: 0,
    spec: { ...facts, years: null },
  });
  const match = { op: 'match', org, job, jobRevision: 1, page: 0 };
  await sql(`INSERT INTO cv_recruit.cohort(stage,account) SELECT 8,account FROM cv_recruit.cards WHERE (facts->>'years')::int<10;
 INSERT INTO cv_recruit.cohort VALUES(8,'${b.id}');
 UPDATE cv_recruit.rollout SET everyone=false WHERE stage=8`);
  const choices = await load();
  assert.equal(choices.items.length, 10);
  assert.equal(choices.more, false);
  assert.equal(
    choices.items.some((row) => row.id === target.id),
    false,
  );
  assert.deepEqual(await post('b', match), choices);
  for (const filter of [{ min: 10 }, { min: 11, max: 11 }]) {
    assert.deepEqual(await load({ filters: filter }), {
      items: [],
      more: false,
    });
  }
  assert.deepEqual(await load({ page: 1 }), { items: [], more: false });
  assert.deepEqual(await load({ saved: true }), { items: [], more: false });
  assert.deepEqual(await post('b', { op: 'inspect', ...target }), {
    items: [],
    more: false,
  });
  await change('b', 'star', target, 403);
  await sql(`INSERT INTO cv_recruit.cohort VALUES(8,'${people[10]}')`);
  assert.equal((await load()).more, true);
  assert.equal((await load({ page: 1 })).items.length, 1);
  await sql(
    `DELETE FROM cv_recruit.cohort WHERE stage=8 AND account='${b.id}'`,
  );
  await post('b', { op: 'browse', org, page: 0 }, 403);
  await post('b', match, 403);
});

test('members lose the company profile on re-review and disablement', async (t) => {
  const f = await setup(t);
  await add(f, 'm', 'hr');
  const { change, post, org } = f;
  assert.equal((await post('m', { op: 'organizations' })).length, 1);
  const owner = async () => (await post('b', { op: 'organizations' }))[0];
  await change('b', 'editOrg', { org, revision: (await owner()).revision, name: 'New review' });
  assert.deepEqual(await post('m', { op: 'organizations' }), []);
  await change('b', 'disableOrg', { org, revision: (await owner()).revision, human: true });
  assert.deepEqual(await post('m', { op: 'organizations' }), []);
  assert.equal((await owner()).state, 'disabled');
});
