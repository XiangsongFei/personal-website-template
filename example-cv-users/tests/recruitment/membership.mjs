import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixture.mjs';
import { parseCommand } from '../../lib/recruitment/contract.ts';
const profile = {
  zh: '澄光',
  en: 'Morning',
  industry: 'Software',
  size: '10–49',
  city: 'Shanghai',
  website: 'https://company.example.invalid',
  about: 'Design tools',
  responsibility: 'Hiring lead',
};
test('company profile rejects contact details and arbitrary URL schemes', () => {
  const command = {
    op: 'createOrg',
    request: crypto.randomUUID(),
    name: 'Morning',
    profile,
  };
  assert.ok(parseCommand(command));
  for (const change of [
    { city: '1@x' },
    { website: 'javascript:alert(1)' },
    { website: 'https://localhost/' },
    { website: 'https://example.invalid/path' },
    { website: 'https://127.0.0.1/' },
    { about: 'Call 13812345678' },
    { id: 'unknown' },
  ])
    assert.equal(
      parseCommand({ ...command, profile: { ...profile, ...change } }),
      null,
    );
});
test('recipient opts into one invite, account and tenant are bound, expiry and exit revoke access', async (t) => {
  const f = await fixture(t);
  await f.open();
  const { sql, change, post } = f;
  const r = await f.account('r');
  await sql(
    `INSERT INTO cv_recruit.staff VALUES('${r.id}','review',now()+interval '1 hour')`,
  );
  const { org } = await change('b', 'createOrg', { name: 'Morning', profile });
  const create = async (tag) => {
    await change(tag, 'openWindow', { human: true });
    const { window } = await post(tag, { op: 'teamInbox' });
    assert.ok(window.ref);
    return window.ref;
  };
  const invite = (id, access = 'hr', tag = 'b', expected = 200) =>
    change(tag, 'inviteMember', { org, id, access, human: true }, expected);
  const ref = await create('c');
  await invite(ref, 'viewer', 'b', 403);
  await change('b', 'submitOrg', { org, revision: 1 });
  assert.deepEqual(
    (await post('r', { op: 'reviewQueue' }))[0].profile,
    profile,
  );
  await change('r', 'approve', { org, revision: 2, human: true });
  const ticket = await invite(ref, 'admin');
  await invite(ref, 'hr', 'b', 403);
  const received = await post('c', { op: 'teamInbox' });
  assert.equal(received.window, null);
  assert.equal(received.invites[0].name, 'Morning');
  assert.doesNotMatch(
    JSON.stringify(received),
    /Hiring lead|account|sender|email/,
  );
  const accept = {
    org,
    id: ticket.id,
    human: true,
    decision: 'joined',
    request: crypto.randomUUID(),
  };
  await change('d', 'replyMember', accept, 403);
  assert.deepEqual(
    await change('c', 'replyMember', accept),
    await change('c', 'replyMember', accept),
  );
  const me = (await post('c', { op: 'organizations' }))[0];
  assert.equal(me.role, 'admin');
  assert.equal(me.profile.responsibility, undefined);
  const d = await create('d');
  await invite(d, 'admin', 'c', 403);
  const old = await invite(d, 'viewer', 'c');
  await sql(
    "UPDATE cv_recruit.team_invites SET expires=now()-interval '1 second' WHERE state='pending'",
  );
  await change(
    'd',
    'replyMember',
    { org, id: old.id, decision: 'joined', human: true },
    403,
  );
  assert.equal((await post('d', { op: 'teamInbox' })).invites.length, 0);
  const fresh = await invite(await create('d'), 'viewer', 'c');
  await change('c', 'leave', { org, human: true });
  await post('c', { op: 'browse', org }, 403);
  await change(
    'd',
    'replyMember',
    { org, id: fresh.id, human: true, decision: 'joined' },
    403,
  );
  await change('b', 'leave', { org, human: true }, 403);
  const final = await invite(await create('d'), 'hr');
  await change('d', 'replyMember', {
    org,
    id: final.id,
    human: true,
    decision: 'declined',
  });
  assert.deepEqual(await post('d', { op: 'organizations' }), []);
  const next = await create('d');
  await change('d', 'closeWindow', { human: true });
  await invite(next, 'hr', 'b', 403);
  assert.equal(
    (await post('b', { op: 'members', org })).sent[0].state,
    'declined',
  );
});
