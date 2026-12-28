import { fixture, facts } from './fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCommand } from '../../lib/recruitment/contract.ts';

test('scoped badge with outstanding requests, preferences CAS and read-all after restart', async (t) => {
  const f = await fixture(t),
    { sql, post, change, account } = f;
  await f.open();
  const reviewer = await account('r');
  await sql(
    `INSERT INTO cv_recruit.staff VALUES('${reviewer.id}','review',now()+interval '1 hour')`,
  );
  await change('a', 'saveDraft', { revision: 0, spec: facts });
  await change('a', 'publishCard', {
    revision: 1,
    consentVersion: 1,
    agree: true,
    search: true,
    contact: true,
    preview: facts,
    show: Object.keys(facts),
  });
  for (const tag of ['b', 'd']) {
    const { org } = await change(tag, 'createOrg', { name: 'Studio ' + tag });
    await change(tag, 'submitOrg', { org, revision: 1 });
    await change('r', 'approve', { org, revision: 2, human: true });
    const {
      items: [card],
    } = await post(tag, { op: 'browse', org, page: 0 });
    await change(tag, 'propose', {
      id: card.id,
      revision: card.revision,
      org,
      human: true,
    });
    const sent = await post(tag, { op: 'sent', org, page: 0 });
    assert.equal(sent.items.length, 1);
    assert.equal(sent.items[0].own, true);
  }
  const count = async (n) =>
    assert.equal((await post('a', { op: 'badge' })).unread, n);
  await count(2);
  await change('a', 'preferences', {
    revision: 0,
    accepting: true,
    badge: false,
  });
  await count(0);
  const inbox = await post('a', { op: 'inbox', page: 0 });
  assert.equal(inbox.unread, 2);
  assert.equal(inbox.preferences.revision, 1);
  await change(
    'a',
    'preferences',
    { revision: 0, accepting: false, badge: true },
    409,
  );
  await f.restart();
  await count(0);
  await change('a', 'preferences', {
    revision: 1,
    badge: true,
    accepting: true,
  });
  await count(2);
  await change('a', 'read', { id: inbox.rows[0].id });
  await count(1);
  await change('b', 'readAll');
  await count(1);
  await change('a', 'readAll');
  await count(0);
  assert.ok(
    (await post('a', { op: 'inbox', page: 0 })).rows.every((row) => row.seen),
  );
  assert.equal(
    parseCommand({
      op: 'preferences',
      accepting: true,
      badge: false,
      request: crypto.randomUUID(),
    }),
    null,
  );

  // Names stay tied to the recipient, even when the current page is empty.
  const { org, company } = inbox.rows[0];
  assert.ok(company);
  await change('a', 'block', { org });
  const next = await post('a', { op: 'inbox', page: 1 });
  assert.deepEqual(next.rows, []);
  assert.deepEqual(next.blocked, [org]);
  assert.deepEqual(next.blockedCompanies, { [org]: company });
  assert.deepEqual((await post('b', { op: 'inbox', page: 0 })).blockedCompanies, {});
  await change('a', 'unblock', { org });
  assert.deepEqual((await post('a', { op: 'inbox', page: 0 })).blockedCompanies, {});
});
