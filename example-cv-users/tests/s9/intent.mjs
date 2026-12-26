import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fixture, profile } from './fixture.mjs';
import { execute } from '../../scripts/s8/commands.mjs';
test('double submission, viewer denial, ignore, actor removal and shutdown', async (t) => {
  const { run, list, db, actors } = await fixture(t);
  const { org } = await run('B', 'create', { profile });
  await run('B', 'submit', { org, revision: 1 });
  await run('R', 'approve', { org, revision: 2 });
  const { site } = await execute(db, actors.A, { action: 'read' });
  const send = (action, revision, extra) =>
    execute(db, actors.A, {
      action,
      request: randomUUID(),
      site,
      revision,
      ...extra,
    });
  await send('save', 0, {
    draft: { values: { roles: 'Frontend' }, show: ['roles'], sources: {} },
  });
  await send('confirm', 1, { agree: true, search: true, contact: true });
  const hit = (await list('B', org)).items[0];
  assert.deepEqual(hit.fields, { roles: 'Frontend' });
  const ref = { id: hit.id, revision: hit.revision, org };
  await run('B', 'invite', { org, tag: 'C', role: 'VIEWER' });
  const invite = (await run('C', 'home')).incoming[0];
  await run('C', 'membersReply', { org, id: invite.id, decision: 'ACCEPTED' });
  await assert.rejects(run('C', 'intent', ref), { code: '42501' });
  await assert.rejects(run('C', 'saveTalent', ref), { code: '42501' });
  await run('B', 'role', { org, tag: 'C', role: 'HR' });
  const outcomes = await Promise.allSettled([
    run('C', 'intent', ref),
    run('B', 'intent', ref),
  ]);
  assert.equal(outcomes.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(
    outcomes.find((x) => x.status === 'rejected').reason.code,
    'PT409',
  );
  const request = (await run('A', 'home')).requests[0];
  await run('A', 'respond', { org, id: request.id, decision: 'IGNORED' });
  assert.equal(
    (await run('B', 'activity', { org, page: 0 })).sent[0].state,
    'IGNORED',
  );
  await db.sql("UPDATE hr.intents SET created=now()-interval '1 hour'");
  await run('C', 'intent', ref);
  const next = (await run('A', 'home')).requests.find(
    (x) => x.state === 'PENDING',
  );
  await run('B', 'remove', { org, tag: 'C' });
  await assert.rejects(run('C', 'intent', ref), { code: '42501' });
  await assert.rejects(
    run('A', 'respond', { org, id: next.id, decision: 'ACCEPTED' }),
    { code: '42501' },
  );
  await run('B', 'disable', { org, revision: 3 });
  await assert.rejects(run('B', 'intent', ref), { code: '42501' });
  await assert.rejects(list('B', org), { code: '42501' });
});
