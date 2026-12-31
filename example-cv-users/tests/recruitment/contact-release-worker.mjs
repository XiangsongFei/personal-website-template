import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, facts } from './fixture.mjs';
import { setup } from './worker.mjs';
import { contactRelease } from '../../scripts/contact/release.mjs';

test('compiled admin + HR, one intent and signed-in choice survive a dropped reply receipt', async t => {
  const db = await fixture(t);
  const { account, change, post, sql } = db;
  const run = direction => sql(`BEGIN;
    SET LOCAL ecv.contact_release='confirmed-email-v1-${direction}';
    ${contactRelease(direction, 'original')}
    COMMIT;`);
  await run('up');
  await db.open();
  const reviewer = await account('review');
  await sql(`INSERT INTO cv_recruit.staff VALUES('${reviewer.id}','review',now()+interval '1 hour')`);
  const { org } = await change('owner', 'createOrg', { name: 'Isolated Company' });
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

  // The fixture maps this local test option to immutable per-Worker bindings.
  const previous = process.env.ECV_CONTACT_TEST;
  let closed, admin, workspace;
  try {
    delete process.env.ECV_CONTACT_TEST;
    closed = await setup(t, undefined, db);
    process.env.ECV_CONTACT_TEST = 'pg';
    admin = await setup(t, undefined, db);
    workspace = await setup(t, undefined, db, undefined, true);
  } finally {
    if (previous === undefined) delete process.env.ECV_CONTACT_TEST;
    else process.env.ECV_CONTACT_TEST = previous;
  }

  const person = await admin.session('person', false);
  const hr = await workspace.session('owner', false);
  const inactive = await closed.session('owner', false);
  const exchange = '/api/contact-exchange';
  const business = '/api/recruitment';
  const call = async (actor, path, command) => {
    const r = await actor.visit(path, command);
    assert.equal(r.status, 200, command.action ?? command.op);
    assert.match(r.headers.get('cache-control'), /no-store/);
    return r.json();
  };
  const reply = { op: 'reply', decision: 'accepted', id: intent, request: crypto.randomUUID() };
  const response = await person.visit(business, reply);
  assert.equal(response.status, 200);
  await response.body.cancel();
  const receipt = await call(person, business, { op: 'receipt', request: reply.request });
  assert.equal(receipt.operation, 'reply');
  assert.equal(receipt.recorded, true);
  const list = await call(person, business, { op: 'inbox', page: 0 });
  assert.deepEqual(list.rows.map(r => r.exchangeRecord), [intent]);
  const sent = { op: 'sent', org, page: 0 };
  assert.equal((await call(inactive, business, sent)).items[0].exchangeRecord, undefined);
  assert.equal((await inactive.visit(exchange, { action: 'read', record: intent, revision: 0, intent })).status, 404);
  assert.equal((await call(hr, business, sent)).items[0].exchangeRecord, intent);
  let record = intent;
  const visit = (actor, action = 'read', revision = 0, fields = {}) =>
    call(actor, exchange, { action, intent, record, revision, ...fields });
  assert.equal((await visit(hr)).address, undefined);
  record = (await visit(hr, 'request', 0, { job })).id;
  const agreed = await visit(person, 'agree', 1);
  assert.deepEqual(agreed.choices, [{ id: 1, label: 'night-person@example.invalid' }]);
  await visit(person, 'choose', 2, { choice: 1 });
  await visit(person, 'confirm', 3);
  assert.equal((await visit(hr)).address, undefined);
  const visible = await visit(hr, 'approve', 4);
  assert.equal(visible.address, agreed.choices[0].label);
  assert.ok(visible.remaining > 0 && visible.remaining <= 86400000);
  assert.equal((await person.visit('/api/account/logout', {})).status, 200);
  const renewed = await admin.session('person', false);
  assert.equal((await visit(renewed)).address, visible.address);
  assert.equal((await visit(renewed, 'stop', 5)).state, 'stopped');
  assert.equal((await visit(hr)).address, undefined);
  await run('down');
  assert.equal((await call(inactive, business, sent)).items[0].state, 'accepted');
  assert.equal(await sql("SELECT count(*) FROM cv_recruit.intents WHERE state='accepted'"), '1');
  assert.equal(await sql('SELECT count(*) FROM cv_recruit.usage'), '0');
});
