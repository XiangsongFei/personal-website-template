import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, facts } from './fixture.mjs';
test('each contact terminal state, hidden details, bookmarks and independent company records', async (t) => {
  const f = await fixture(t);
  const { sql, account, change, post } = f;
  await f.open();
  const reviewer = await account('r');
  await sql(
    `INSERT INTO cv_recruit.staff VALUES('${reviewer.id}','review',now()+interval '1 hour')`,
  );
  const company = async (tag) => {
    const { org } = await change(tag, 'createOrg', { name: 'Company ' + tag });
    await change(tag, 'submitOrg', { org, revision: 1 });
    await change('r', 'approve', { org, revision: 2, human: true });
    return org;
  };
  const org = await company('b'),
    other = await company('c');
  const list = async (tag, org) =>
    post(tag, { op: 'browse', org, saved: true, page: 0 });
  const states = [
    'accepted',
    'declined',
    'ignored',
    'cancelled',
    'expired',
    'blocked',
  ];
  for (const [i, decision] of states.entries()) {
    const tag = 'p' + i;
    const spec = { ...facts, years: i };
    await change(tag, 'saveDraft', {
      revision: 0,
      spec,
      details: { summary: 'Not disclosed' },
    });
    await change(tag, 'publishCard', {
      revision: 1,
      agree: true,
      contact: true,
      search: true,
      show: Object.keys(spec),
      preview: spec,
      consentVersion: 1,
    });
    const [hit] = (await post('b', { op: 'browse', org, page: 0 })).items;
    const target = { org, id: hit.id, revision: hit.revision };
    await change('b', 'star', target);
    await change('b', 'star', target);
    assert.equal((await list('b', org)).items.length, 1);
    assert.equal((await list('c', other)).items.length, 0);
    for (let n = 0; n < 2; n++)
      await change('b', 'unstar', { org, id: hit.id });
    assert.equal((await list('b', org)).items.length, 0);
    const { id } = await change('b', 'propose', { ...target, human: true });
    const inbox = async () => post(tag, { op: 'inbox' });
    assert.equal((await inbox()).unread, 1);
    await change(tag, 'read', { id });
    assert.equal((await inbox()).unread, 0);
    if (decision === 'cancelled')
      await change('b', 'cancelIntent', { id, org });
    else if (decision === 'expired') {
      await sql(
        `UPDATE cv_recruit.intents SET expires=clock_timestamp()+interval '1500 milliseconds' WHERE id='${id}'`,
      );
      assert.equal((await inbox()).rows[0].state, 'pending');
      await new Promise((resolve) => setTimeout(resolve, 1700));
    } else if (decision === 'blocked') {
      await change(tag, 'block', { org });
      await change(tag, 'unblock', { org });
      assert.deepEqual((await inbox()).blocked, []);
    } else await change(tag, 'reply', { id, decision });
    await change(tag, 'reply', { id, decision: 'accepted' }, 403);
    const terminal = decision === 'blocked' ? 'cancelled' : decision;
    assert.equal((await inbox()).rows[0].state, terminal);
    await change(tag, 'withdraw', { revision: 2, agree: true });
    const row = (await post('b', { op: 'sent', org, page: 0 })).items.find(
      (x) => x.id === id,
    );
    assert.equal(row.state, terminal);
    assert.deepEqual(Object.keys(row).sort(), [
      'created',
      'id',
      'own',
      'state',
    ]);
    assert.deepEqual(
      (await post('c', { op: 'sent', org: other, page: 0 })).items,
      [],
    );
  }
  await change('b', 'disableOrg', { org, revision: 3, human: true });
  await post('b', { op: 'sent', org }, 403);
});
