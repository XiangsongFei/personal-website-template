import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import { jointApp } from '../../scripts/s10/app.mjs';
import { TEST_PASSWORD } from '../auth-fixture.mjs';
import { randomUUID } from 'node:crypto';

test(
  'candidate keyboard reply, ignore, expiration and fresh C voluntary exit',
  { timeout: 120000 },
  async (t) => {
    const app = await jointApp(40183, 30);
    let b;
    t.after(async () => {
      try {
        await b?.close();
      } finally {
        await app.close();
      }
    });
    const { origin, db } = app;
    b = await chromium.launch();
    async function login(tag) {
      const p = await b.newPage({
        locale: 'en-US',
        viewport: { width: 768, height: 900 },
      });
      p.setDefaultTimeout(13500);
      let scope;
      p.on('request', (r) => {
        if (r.url() === origin + '/api/talent')
          scope = r.headers()['x-workspace-draft-scope'];
      });
      await p.goto(origin + '/login');
      await p.fill(
        '[name=email]',
        'user-' + tag.toLowerCase() + '@example.invalid',
      );
      await p.fill('[name=password]', TEST_PASSWORD);
      await p.press('[name=password]', 'Enter');
      await p.waitForURL('**/dashboard');
      await p.goto(origin + '/dashboard/enterprise');
      await p.locator('[data-org]').waitFor();
      const send = async (data, status = 200) => {
        const response = await p.request.post(origin + '/api/talent', {
          headers: { Origin: origin, 'X-Workspace-Draft-Scope': scope },
          data,
        });
        assert.equal(response.status(), status);
        return response.json();
      };
      const org = (action, fields = {}) =>
        send({
          action: 'enterprise',
          payload: {
            action,
            ...fields,
            ...(action === 'home' ? {} : { request: randomUUID() }),
          },
        });
      return { p, send, org };
    }
    const A = await login('A'),
      G = await login('G'),
      C = await login('C');
    const { site } = await A.send({ action: 'read' });
    await A.send({
      action: 'save',
      request: randomUUID(),
      site,
      revision: 0,
      draft: {
        values: { roles: 'Frontend', name: 'PrivateMarker' },
        show: ['roles'],
        sources: {},
      },
    });
    await A.send({
      action: 'confirm',
      revision: 1,
      site,
      request: randomUUID(),
      agree: true,
      search: true,
      contact: true,
    });
    const org = (await G.org('home')).orgs[0].id;
    const query = {
      action: 'search',
      org,
      page: 0,
      filters: { roles: 'Frontend' },
    };
    const hit = (await G.send(query)).items[0];
    assert.deepEqual(hit.fields, { roles: 'Frontend' });
    const send = async () => {
      const result = await G.org('intent', {
        org,
        id: hit.id,
        revision: hit.revision,
      });
      await A.p.goto(origin + '/dashboard/notifications');
      await A.p.locator('[data-unread="1"]').waitFor();
      return result.id;
    };
    for (const state of ['ACCEPTED', 'IGNORED']) {
      const id = await send();
      await A.p.locator('[data-do=' + state + ']').press('Enter');
      await A.p.locator('[data-state=' + state + ']').waitFor();
      const company = await G.send({
        action: 'notifications',
        payload: { action: 'mail', org, page: 0 },
      });
      const row = company.rows.find((x) => x.id === id);
      assert.equal(row.state, state);
      assert.equal(row.name, undefined);
      assert.equal(row.read, undefined);
      await db.sql("UPDATE hr.intents SET created=created-interval '1 hour'");
    }
    await send();
    await db.sql(
      "UPDATE hr.intents SET expires=now()-interval '1 minute' WHERE state='PENDING'",
    );
    await A.p.reload();
    await A.p.locator('[data-state=EXPIRED]').waitFor();
    assert.equal(await A.p.locator('[data-do=ACCEPTED]').count(), 0);
    await G.org('invite', { org, role: 'HR', tag: 'C' });
    const inbox = await C.org('home');
    assert.equal(inbox.orgs.length, 0);
    await C.org('membersReply', {
      decision: 'ACCEPTED',
      org,
      id: inbox.incoming[0].id,
    });
    assert.equal((await C.org('home')).orgs[0].role, 'HR');
    await C.p.reload();
    await C.p.locator('[data-company]').click();
    await C.p.click('[data-panel=settings]');
    C.p.once('dialog', (d) => d.accept());
    await C.p.click('[data-op=leave]');
    await C.p.locator('[data-company-state]').waitFor({ state: 'detached' });
    assert.equal((await C.org('home')).orgs.length, 0);
    await C.send(query, 403);
    assert.equal(
      await db.sql(
        "SELECT count(*) FROM hr.events e JOIN hr.people p ON e.uid=p.uid WHERE tag='C' AND operation='leave'",
      ),
      '1',
    );
    await C.p.goto(origin + '/account');
    await C.p
      .getByRole('button', { name: /退出登录|Sign out|Log out/ })
      .click();
    await C.p.waitForURL('**/login');
    assert.equal(
      await db.sql(
        "SELECT count(*) FROM site_private.local_sessions s JOIN hr.people p ON s.uid=p.uid WHERE tag='C'",
      ),
      '0',
    );
  },
);
