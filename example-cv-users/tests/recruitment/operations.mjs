import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, facts } from './fixture.mjs';
import { parseCommand } from '../../lib/recruitment/contract.ts';
async function scenario(t) {
  const f = await fixture(t),
    { post, change, sql, account } = f;
  await f.open();
  const reviewer = await account('r'),
    staff = await account('s');
  await sql(
    `INSERT INTO cv_recruit.staff VALUES('${reviewer.id}','review',now()+interval '1 hour'),('${staff.id}','operations',now()+interval '1 hour')`,
  );
  const { org } = await change('b', 'createOrg', { name: 'Support sample' });
  await change('b', 'submitOrg', { org, revision: 1 });
  await change('r', 'approve', { org, revision: 2, human: true });
  await change('a', 'saveDraft', {
    spec: facts,
    revision: 0,
    details: { summary: 'not disclosed' },
  });
  await change('a', 'publishCard', {
    revision: 1,
    consentVersion: 1,
    preview: facts,
    agree: true,
    show: Object.keys(facts),
    contact: true,
    search: true,
  });
  const hit = (await post('b', { org, op: 'browse' })).items[0];
  const { id } = await change('b', 'propose', {
    org,
    id: hit.id,
    revision: hit.revision,
    human: true,
  });
  return { ...f, org, id };
}
for (const op of ['holdSender', 'holdOrg'])
  test('separated roles and case-bound action: ' + op, async (t) => {
    const { post, change, org, id, sql } = await scenario(t);
    const note = 'Request in review';
    const report = { subject: 'contact', note, id };
    await change('c', 'report', report, 403);
    const { id: claim } = await change('a', 'report', report);
    const decision = { reason: 'safety', id: claim, revision: 2, human: true };
    await change('s', op, { ...decision, revision: 1 }, 403);
    await change('s', 'resolve', {
      id: claim,
      revision: 1,
      human: true,
      decision: 'review',
      response: 'Under review',
    });
    for (const tag of ['b', 'r', 'a']) await change(tag, op, decision, 403);
    await change('s', op, { ...decision, human: false }, 403);
    await change('s', op, { ...decision, reason: 'other' }, 403);
    await change('s', op, decision);
    const desk = await post('s', { op: 'desk' });
    assert.equal(desk.metrics.onHold, 1);
    assert.equal(desk.cases[0].note, note);
    assert.equal(
      desk.cases[0].restriction,
      op === 'holdSender' ? 'member' : 'organization',
    );
    assert.doesNotMatch(
      JSON.stringify(desk.history),
      /reviewer|not disclosed|Request in review|author|Under review/,
    );
    await post('s', { op: 'browse', org }, 403);
    await post('b', { op: 'browse', org }, 403);
    assert.equal((await post('b', { op: 'self' })).state, 'not_joined');
    assert.equal((await post('a', { op: 'inbox' })).rows[0].state, 'cancelled');
    await change('s', 'releaseHold', { ...decision, revision: 3 });
    assert.equal((await post('b', { op: 'browse', org })).items.length, 1);
    assert.equal((await post('a', { op: 'inbox' })).rows[0].state, 'cancelled');
    assert.equal(
      (await post('a', { op: 'reports' }))[0].response,
      'Under review',
    );
    await change('s', 'resolve', {
      ...decision,
      revision: 4,
      decision: 'closed',
    });
    await change('s', op, { ...decision, revision: 5 }, 403);
    assert.equal(
      await sql('SELECT count(*) FROM cv_recruit.restrictions'),
      '1',
    );
    assert.equal(
      await sql(
        'SELECT count(*) FROM cv_product_private.accounts WHERE security_hold',
      ),
      '0',
    );
  });
test('no operations-only command accepts a user, organization id or price in place of a report reference', () => {
  const base = {
    op: 'holdOrg',
    id: crypto.randomUUID(),
    revision: 2,
    human: true,
    reason: 'safety',
    request: crypto.randomUUID(),
  };
  assert.ok(parseCommand(base));
  for (const falseClaim of [
    { org: crypto.randomUUID() },
    { tag: 'A' },
    { price: 1 },
    { reason: '' },
    { human: false },
  ])
    assert.equal(parseCommand({ ...base, ...falseClaim }), null);
  assert.equal(
    parseCommand({
      op: 'report',
      request: crypto.randomUUID(),
      subject: 'company',
      note: '123456789',
    }),
    null,
  );
});

test('moderation requires current organization and contact rollout except a human release', async (t) => {
  const { change, sql, id } = await scenario(t);
  const { id: caseId } = await change('a', 'report', {
    subject: 'contact',
    id,
  });
  await change('s', 'resolve', {
    id: caseId,
    revision: 1,
    human: true,
    decision: 'review',
  });
  const body = { id: caseId, revision: 2, human: true, reason: 'safety' };
  for (const stage of [10, 9]) {
    await sql(
      'UPDATE cv_recruit.rollout SET enabled=false,everyone=false WHERE stage=' +
        stage,
    );
    for (const action of ['holdSender', 'holdOrg'])
      await change('s', action, body, 403);
    await sql(
      'UPDATE cv_recruit.rollout SET enabled=true,everyone=true WHERE stage=' +
        stage,
    );
  }
  await change('s', 'holdOrg', body);
  await sql(
    'UPDATE cv_recruit.rollout SET enabled=false,everyone=false WHERE stage IN(9,10)',
  );
  await change('s', 'releaseHold', { ...body, revision: 3 });
  assert.equal(
    await sql(
      'SELECT count(*) FROM cv_recruit.restrictions WHERE released IS NULL',
    ),
    '0',
  );
});

for (const expiry of ['1 hour', '-1 minute'])
  test(
    'independent operator can lift a case hold after an actor changes role: ' +
      expiry,
    async (t) => {
      const { account, sql, change, post, id } = await scenario(t);
      const { id: claim } = await change('a', 'report', {
        subject: 'contact',
        id,
      });
      await change('s', 'resolve', {
        id: claim,
        human: true,
        revision: 1,
        decision: 'review',
      });
      const op = { id: claim, reason: 'safety', human: true, revision: 2 };
      await change('s', 'holdOrg', op);
      const b = await account('b');
      const other = await account('other-operator');
      await sql(
        `INSERT INTO cv_recruit.staff VALUES('${b.id}','operations',now()+interval '${expiry}'),('${other.id}','operations',now()+interval '2 hours')`,
      );
      await change('b', 'releaseHold', { ...op, revision: 3 }, 403);
      await change('other-operator', 'releaseHold', { ...op, revision: 3 });
      assert.equal((await post('s', { op: 'desk' })).metrics.onHold, 0);
      assert.equal(
        (await post('a', { op: 'inbox' })).rows[0].state,
        'cancelled',
      );
      assert.equal(
        await sql(
          'SELECT count(*) FROM cv_recruit.restrictions WHERE released IS NOT NULL',
        ),
        '1',
      );
    },
  );

for (const action of ['holdOrg', 'holdSender'])
  test(action + ' retires pending membership even after release', async (t) => {
    const { change, post, org, id } = await scenario(t);
    const { id: report } = await change('a', 'report', { subject: 'contact', id });
    await change('s', 'resolve', { id: report, revision: 1, human: true, decision: 'review' });
    const { org: other } = await change('d', 'createOrg', { name: 'Other' });
    await change('d', 'submitOrg', { org: other, revision: 1 });
    await change('r', 'approve', { org: other, revision: 2, human: true });
    const sender = action === 'holdSender';
    const company = sender ? other : org;
    const member = sender ? 'b' : 'd';
    const owner = sender ? 'd' : 'b';
    await change(member, 'apply', { org: company });
    await change(member, 'openWindow', { human: true });
    const inbox = () => post(member, { op: 'teamInbox' });
    await change(owner, 'inviteMember', {
      org: company, id: (await inbox()).window.ref, access: 'hr', human: true,
    });
    await change(member, 'openWindow', { human: true });
    assert.equal((await inbox()).invites.length, 1);
    const decision = { id: report, reason: 'safety', human: true };
    await change('s', action, { ...decision, revision: 2 });
    await change('s', 'releaseHold', { ...decision, revision: 3 });
    assert.deepEqual((await inbox()).invites, []);
    if (sender) assert.equal((await inbox()).window, null);
    assert.deepEqual((await post(owner, { op: 'members', org: company })).applications, []);
  });

test('support allowance is per person, idempotent, and never uses organization capacity', async (t) => {
  const { change, post, org } = await scenario(t);
  const command = { subject: 'access', request: crypto.randomUUID() };
  const first = await change('a', 'report', command);
  assert.deepEqual(await change('a', 'report', command), first);
  assert.deepEqual((await post('a', { op: 'usage' })).support, { used: 1, limit: 10 });
  assert.equal((await post('b', { op: 'usage', org })).support, null);
  assert.equal((await post('b', { op: 'usage' })).support.used, 0);
  for (let i = 1; i < 9; i++) await change('a', 'report', { subject: 'access' });
  const last = await Promise.all([0, 1].map(async () => {
    const a = await post('a', { op: 'usage' });
    return a.support.used;
  }));
  assert.deepEqual(last, [9, 9]);
  await change('a', 'report', { subject: 'company' });
  await change('a', 'report', { subject: 'company' }, 429);
  assert.equal((await post('a', { op: 'usage' })).support.used, 10);
});

test('two independent support submissions contend for a single remaining slot', async (t) => {
  const f = await fixture(t);
  await f.open();
  const person = await f.account('capacity');
  for (let n = 1; n <= 9; n++) {
    await f.change('capacity', 'report', { subject: 'access' });
  }
  const { envelope } = await import('./native.mjs');
  const results = await Promise.all(['company', 'consent'].map(async (subject) => {
    const proof = await envelope(f, person, 'recruitment_v1', {
      op: 'report', subject, request: crypto.randomUUID(),
    });
    return (await f.wire('/rpc/ecv_recruitment_v1', 'POST', proof, person.token)).status;
  }));
  assert.deepEqual(results.sort(), [200, 429]);
  assert.equal((await f.post('capacity', { op: 'usage' })).support.used, 10);
});
