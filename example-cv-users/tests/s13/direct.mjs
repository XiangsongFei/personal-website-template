import { randomUUID } from 'node:crypto';
import { notifications } from '../../scripts/s10/store.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import { platformApp } from '../../scripts/s13/service.mjs';
import { login } from '../s12/client.mjs';
test('an authenticated lower-stage client with an installed synthetic RPC cannot call a closed stage', async (t) => {
  const app = await platformApp(44185, 30, true);
  t.after(() => app.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const u = await login(browser, app.origin, 'D');
  const { orgs } = await u.enterprise('home');
  assert.ok(orgs.length);
  for (const [action, body] of [
    ['matching', { action: 'spaces' }],
    ['agent', { op: 'list', org: orgs[0].id }],
    ['platform', { op: 'identity' }],
  ])
    assert.deepEqual(await u.command(action, body, 404), {
      error: 'unavailable',
    });
});
test('inbox-only closure protects legacy reads and nested writes despite a live S10 fixture', async (t) => {
  const app = await platformApp(44186, 30, false, true);
  t.after(() => app.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const u = await login(browser, app.origin, 'D');
  const { orgs, requests } = await u.enterprise('home');
  assert.deepEqual(requests, []);
  assert.ok(orgs.length);
  const org = orgs[0].id;
  // A real synthetic receipt exists inside the database behind the closed Worker.
  const a = await login(browser, app.origin, 'A');
  const { site, revision } = await a.api({ action: 'read' });
  await a.api({
    action: 'save',
    site,
    revision,
    request: randomUUID(),
    draft: { values: { roles: 'Frontend' }, show: ['roles'], sources: {} },
  });
  await a.api({
    action: 'confirm',
    site,
    revision: revision + 1,
    agree: true,
    search: true,
    contact: true,
    request: randomUUID(),
  });
  const actor = JSON.parse(
    await app.db.sql(
      "SELECT json_build_object('id',s.uid,'sid',s.sid) FROM site_private.local_sessions s JOIN hr.people p ON p.uid=s.uid WHERE p.tag='D'",
    ),
  );
  const id = await app.db.sql('SELECT id FROM talent.projection WHERE contact');
  await notifications(app.db, actor, {
    action: 'intent',
    id,
    org,
    revision: revision + 2,
    request: randomUUID(),
  });
  assert.equal(
    (await notifications(app.db, actor, { action: 'mail', org, page: 0 })).rows
      .length,
    1,
  );
  assert.deepEqual((await a.enterprise('home')).requests, []);
  assert.equal(await app.db.sql('SELECT count(*) FROM hr.intents'), '1');
  for (const op of ['intent', 'respond'])
    assert.deepEqual(await u.enterprise(op, { org }, 404), {
      error: 'unavailable',
    });
  assert.deepEqual((await u.enterprise('activity', { org, page: 0 })).sent, []);
  assert.deepEqual(await u.command('notifications', { action: 'badge' }, 404), {
    error: 'unavailable',
  });
});
