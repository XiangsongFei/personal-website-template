import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, facts } from './fixture.mjs';
import { contactPreflight, contactRelease } from '../../scripts/contact/release.mjs';
import { inboxRelease } from '../../scripts/recruitment/inbox-release.mjs';
import { memberAccess } from '../../scripts/recruitment/member-access.mjs';

const release = (direction, variant = 'original', after = '') =>
  `BEGIN;
SET LOCAL ecv.contact_release='confirmed-email-v1-${direction}';
${contactRelease(direction, variant)}
${after}
COMMIT;`;
const error = { code: 'P0001' };
const interrupted = { code: '22012' };

test('contact release refuses unsupported direction and variant', () => {
  assert.throws(() => contactRelease('drop', 'original'), /DIRECTION/);
  assert.throws(() => contactRelease('up'), /VARIANT/);
  for (const direction of ['up', 'down']) {
    assert.doesNotMatch(contactRelease(direction, 'members'), /^(?:BEGIN|COMMIT);/m);
  }
});

test('controlled release checks #260, router, explicit gate and transaction rollback', async (t) => {
  const { sql } = await fixture(t);
  const router = () => sql(`SELECT json_build_array(oid,proowner,proconfig,proacl,prosrc,
    pg_has_role(current_user,proowner,'SET'),has_schema_privilege(proowner,'cv_recruit','CREATE'))::text
    FROM pg_proc WHERE oid='cv_recruit.run(jsonb)'::regprocedure`);
  const initial = await router();
  await assert.rejects(sql('BEGIN;\n' + contactRelease('up', 'original') + 'COMMIT;'), error);
  await assert.rejects(sql(release('up', 'members')), error);
  await sql('BEGIN;\n' + inboxRelease('down') + 'COMMIT;');
  await assert.rejects(sql(release('up')), error);
  await sql('BEGIN;\n' + inboxRelease('up') + 'COMMIT;');
  await assert.rejects(sql(release('up', 'original', 'SELECT 1/0;')), interrupted);
  assert.equal(await router(), initial);
  assert.equal(await sql("SELECT to_regnamespace('cv_contact_candidate') IS NULL"), 't');
  const probe = direction => sql(`BEGIN READ ONLY;
    SET LOCAL ecv.contact_release='confirmed-email-v1-${direction}';
    ${contactPreflight(direction, 'original')}
    ROLLBACK;`);
  await probe('up');
  assert.equal(await router(), initial);
  await sql(release('up'));
  await probe('down');
  const live = await router();
  await assert.rejects(sql(release('up')), error);
  await assert.rejects(sql(release('down', 'original', 'SELECT 1/0;')), interrupted);
  assert.equal(await router(), live);
  await sql(release('down'));
  await assert.rejects(sql(release('down')), error);
  assert.equal(await router(), initial);
  await sql("SET ecv.member_access='isolated-apply';\n" + memberAccess('apply'));
  const members = await router();
  await assert.rejects(sql(release('up')), error);
  await sql(release('up', 'members'));
  await sql(release('down', 'members'));
  assert.equal(await router(), members);
  await sql("SET ecv.member_access='isolated-revert';\n" + memberAccess('revert'));
  assert.equal(await router(), initial);
});

test('dual consent: rotation, lost response, concurrent confirmation, stop and reinstall', async (t) => {
  const db = await fixture(t);
  const { account, sql, change, post } = db;
  await db.open();
  const reviewer = await account('review');
  await sql(`INSERT INTO cv_recruit.staff VALUES('${reviewer.id}','review',now()+interval '1 hour')`);
  const { org } = await change('owner', 'createOrg', { name: 'Synthetic Studio' });
  await change('owner', 'submitOrg', { org, revision: 1 });
  await change('review', 'approve', { org, revision: 2, human: true });
  await change('person', 'saveDraft', { spec: facts, revision: 0 });
  await change('person', 'publishCard', {
    preview: facts, show: Object.keys(facts), revision: 1,
    consentVersion: 1, search: true, contact: true, agree: true,
  });
  const { id: job } = await change('owner', 'saveJob', { org, title: 'Analyst', revision: 0, spec: facts });
  const card = (await post('owner', { op: 'browse', org, page: 0 })).items[0];
  const { id: intent } = await change('owner', 'propose', { org, id: card.id, revision: card.revision, human: true });
  // Treat the acknowledge body as lost. Reconcile from the inbox before doing anything else.
  await change('person', 'reply', { id: intent, decision: 'accepted' });
  const inbox = async () => (await post('person', { op: 'inbox', page: 0 })).rows;
  assert.deepEqual((await inbox()).map(r => [r.id, r.state]), [[intent, 'accepted']]);
  const counts = () => sql(`SELECT json_build_array((SELECT count(*) FROM cv_recruit.intents),
    (SELECT count(*) FROM cv_recruit.tasks),(SELECT count(*) FROM cv_recruit.usage))::text`);
  const before = await counts();
  assert.deepEqual(JSON.parse(before), [1, 0, 0]);
  await sql(release('up'));
  let record = intent;
  const visit = (who, action = 'read', revision = 0, extra = {}, status = 200) =>
    post(who, { op: 'workspaceExchange', intent, record, revision, action, ...extra }, status);
  const initial = await visit('owner');
  assert.deepEqual(initial.jobs, [{ id: job, title: 'Analyst' }]);
  assert.equal(initial.address, undefined);
  assert.equal((await visit('person')).choices, undefined);
  await visit('owner', 'request', 0, { job });
  const waiting = await visit('owner');
  assert.equal(waiting.state, 'waiting');
  record = waiting.id;
  assert.equal(await sql("SELECT bool_and(deadline-updated=interval '72 hours') FROM cv_contact_candidate.exchange"), 't');
  await sql("UPDATE cv_contact_candidate.exchange SET deadline=clock_timestamp() WHERE state='waiting'");
  const expired = await visit('person');
  assert.equal(expired.state, 'expired');
  const renew = async row => {
    const next = await visit('owner', 'renew', row.revision);
    assert.equal(next.state, 'waiting');
    assert.notEqual(record, next.id);
    record = next.id;
  };
  await renew(expired);
  async function approve(address) {
    const agreed = await visit('person', 'agree', 1);
    assert.deepEqual(agreed.choices, [{ id: 1, label: address }]);
    assert.equal((await visit('owner')).choices, undefined);
    await visit('person', 'choose', 2, { choice: 1 });
    assert.equal((await visit('person', 'confirm', 3)).address, undefined);
    assert.equal((await visit('owner')).address, undefined);
    const replies = await Promise.all([visit('owner', 'approve', 4), visit('owner', 'approve', 4)]);
    assert.deepEqual(replies.map(r => r.stale).sort(), [false, true]);
    assert.equal(replies.find(r => r.stale).address, undefined);
    assert.equal(replies.find(r => !r.stale).address, address);
    assert.equal(await sql("SELECT bool_and(visible_until-updated=interval '24 hours') FROM cv_contact_candidate.exchange WHERE state='shared'"), 't');
  }
  await approve('night-person@example.invalid');
  await db.restart();
  assert.equal((await visit('owner')).address, 'night-person@example.invalid');
  const updated = 'night-rotated@example.invalid';
  await sql(`UPDATE auth.users SET email='${updated}' WHERE email='night-person@example.invalid'`, true);
  const retired = await visit('owner');
  assert.equal(retired.address, undefined);
  assert.equal(retired.canRenew, true);
  await renew(retired);
  await approve(updated);
  await sql("UPDATE cv_contact_candidate.exchange SET visible_until=clock_timestamp() WHERE state='shared'");
  const timedOut = await visit('owner');
  assert.equal(timedOut.state, 'expired');
  assert.equal(timedOut.address, undefined);
  await renew(timedOut);
  await approve(updated);
  await sql(release('down'));
  assert.equal((await inbox())[0].state, 'accepted');
  const history = () => sql("SELECT jsonb_agg(to_jsonb(e) ORDER BY id,version)::text FROM cv_contact_candidate.events e");
  const retiredEvents = await history();
  assert.doesNotMatch(retiredEvents, /@/);
  assert.equal(JSON.parse(retiredEvents).filter(e => e.action === 'rollback').length, 1);
  await sql(release('up'));
  const closed = await visit('owner');
  assert.equal(closed.state, 'closed');
  assert.equal(closed.address, undefined);
  await visit('owner', 'renew', closed.revision, {}, 409);
  assert.equal(await history(), retiredEvents);
  assert.equal(await counts(), before);
});

test('job revision and revoked contact permission close active displays independently', async t => {
  const db = await fixture(t);
  const { sql, account, change, post } = db;
  await sql(release('up'));
  await db.open();
  const reviewer = await account('review');
  await sql(`INSERT INTO cv_recruit.staff VALUES('${reviewer.id}','review',now()+interval '1 hour')`);
  const { org } = await change('owner', 'createOrg', { name: 'Fictional Lab' });
  await change('owner', 'submitOrg', { org, revision: 1 });
  await change('review', 'approve', { org, revision: 2, human: true });
  const sessions = [];
  for (const tag of ['one', 'two']) {
    const { id: job } = await change('owner', 'saveJob', { org, title: 'Analyst ' + tag, revision: 0, spec: facts });
    await change(tag, 'saveDraft', { spec: facts, revision: 0 });
    await change(tag, 'publishCard', {
      preview: facts, show: Object.keys(facts), revision: 1,
      consentVersion: 1, search: true, contact: true, agree: true,
    });
    const rows = (await post('owner', { op: 'browse', org, page: 0 })).items;
    const card = rows.find(c => sessions.every(x => x.card.id !== c.id));
    assert.ok(card);
    const { id: intent } = await change('owner', 'propose', { org, id: card.id, revision: card.revision, human: true });
    await change(tag, 'reply', { id: intent, decision: 'accepted' });
    let record = intent;
    const act = (who, action, revision, more = {}) =>
      post(who, { op: 'workspaceExchange', action, intent, record, revision, ...more });
    record = (await act('owner', 'request', 0, { job })).id;
    await act(tag, 'agree', 1);
    await act(tag, 'choose', 2, { choice: 1 });
    await act(tag, 'confirm', 3);
    const shared = await act('owner', 'approve', 4);
    assert.equal(shared.address, 'night-' + tag + '@example.invalid');
    sessions.push({ card, job, read: () => act('owner', 'read', 0) });
  }
  await change('owner', 'saveJob', { org, id: sessions[0].job, title: 'Updated job', revision: 1, spec: facts });
  const invalid = await sessions[0].read();
  assert.equal(invalid.state, 'closed');
  assert.equal(invalid.address, undefined);
  assert.equal((await sessions[1].read()).state, 'shared');
  await change('two', 'revokeContact', { revision: 2 });
  const revoked = await sessions[1].read();
  assert.equal(revoked.state, 'closed');
  assert.equal(revoked.address, undefined);
  assert.equal(await sql('SELECT count(*) FROM cv_contact_candidate.exchange WHERE selected IS NOT NULL'), '0');
});
