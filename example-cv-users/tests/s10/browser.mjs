import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import { TEST_PASSWORD } from '../auth-fixture.mjs';
import { profile } from '../s9/fixture.mjs';
import { jointApp } from '../../scripts/s10/app.mjs';
const out = process.env.S10_OUTPUT ?? '.runtime/s10-browser';
mkdirSync(out, { recursive: true });
test(
  'S10 two verified employers, mobile inbox, ambiguous response, withdrawal and restart',
  { timeout: 210000 },
  async (t) => {
    const service = await jointApp(40181, 30);
    let browser;
    t.after(async () => {
      try {
        await browser?.close();
      } finally {
        await service.close();
      }
    });
    const { origin, db } = service;
    const errors = [];
    const mail = origin + '/dashboard/notifications',
      work = origin + '/dashboard/enterprise';
    browser = await chromium.launch();
    console.log('Chromium', browser.version());
    const login = async (tag, width) => {
      const context = await browser.newContext({
        locale: 'zh-CN',
        viewport: { width, height: 850 },
        hasTouch: width < 800,
        serviceWorkers: 'block',
      });
      const p = await context.newPage();
      p.setDefaultTimeout(12000);
      let scope;
      p.on('request', (req) => {
        if (req.url() === origin + '/api/talent')
          scope = req.headers()['x-workspace-draft-scope'];
      });
      p.on('pageerror', (e) => errors.push(e.message));
      p.on('response', (r) => {
        if (r.status() >= 400)
          console.log('http', tag, r.status(), new URL(r.url()).pathname);
      });
      await context.route('**/*', (route) => {
        if (new URL(route.request().url()).origin === origin)
          return route.continue();
        errors.push('outside loopback');
        return route.abort();
      });
      await p.goto(origin + '/login', { waitUntil: 'commit' });
      await p.fill(
        '[name=email]',
        'user-' + tag.toLowerCase() + '@example.invalid',
      );
      await p.fill('[name=password]', TEST_PASSWORD);
      await p.press('[name=password]', 'Enter');
      await p.waitForURL('**/dashboard');
      await p.goto(work);
      await p.locator('[data-org]').waitFor();
      assert.ok(scope);
      const api = async (action, args = {}, status = 200) => {
        const r = await p.request.post(origin + '/api/talent', {
          data: {
            action: 'enterprise',
            payload: {
              action,
              ...args,
              ...(action === 'home' ? {} : { request: randomUUID() }),
            },
          },
          headers: { Origin: origin, 'X-Workspace-Draft-Scope': scope },
        });
        assert.equal(r.status(), status, action);
        return r.json();
      };
      return { p, api };
    };
    const shot = async (p, name) => {
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        name,
      );
      await p.screenshot({ path: out + '/' + name + '.png', fullPage: true });
    };
    const click = (p, action) =>
      p
        .locator('[data-do="' + action + '"]')
        .first()
        .click();
    const open = async (p, org) => {
      await p.goto(work);
      await p.selectOption('[data-org]', org);
      await p.click('[data-panel=sent]');
      await p.locator('a[href*="notifications?org="]').click();
      await p.getByRole('heading', { name: '企业联系记录' }).waitFor();
    };
    const A = await login('A', 390),
      B = await login('B', 1440),
      C = await login('C', 768),
      D = await login('D', 1024),
      R = await login('R', 1024);
    const { p: a } = A;
    const { org } = await B.api('create', { profile });
    await B.api('submit', { org, revision: 1 });
    await R.api('approve', { org, revision: 2 });
    await B.api('invite', { org, tag: 'C', role: 'HR' });
    const invitation = (await C.api('home')).incoming[0];
    await C.api('membersReply', {
      org,
      id: invitation.id,
      decision: 'ACCEPTED',
    });
    const other = (await D.api('home')).orgs[0].id;
    await a.goto(origin + '/dashboard/talent');
    await a.fill('#s8-roles', 'Frontend');
    await a.check('[data-show=roles]');
    await a.click('[data-step="1"]');
    await a.fill('#s8-name', 'RiverDemo');
    await a.check('[data-show=name]');
    await a.fill('#s8-summary', 'HIDDEN-MARKER');
    await a.tap('[data-action=save]');
    await a.locator('[data-state=DRAFT]').waitFor();
    await a.tap('[data-action=preview]');
    await a.check('[name=search][value=yes]');
    await a.check('[name=contact][value=yes]');
    await a.check('#s8-agree');
    await a.tap('[data-action=confirm]');
    await a.locator('[data-state=ACTIVE]').waitFor();
    console.log('candidate ready');
    async function invite({ p }, id) {
      await p.goto(work);
      await p.selectOption('[data-org]', id);
      await p.click('[data-panel=search]');
      await p.locator('[data-detail]').first().waitFor();
      await p.fill('[name=q]', 'RiverDemo');
      await p.press('[name=q]', 'Enter');
      await p.getByText('本页 1 · 已是末页').waitFor();
      assert.equal(await p.locator('[data-op=intent]').count(), 1);
      const response = p.waitForResponse(
        (r) =>
          r.url() === origin + '/api/talent' &&
          r.request().postDataJSON().payload?.action === 'intent',
      );
      await p.click('[data-op=intent]');
      const result = await response;
      assert.equal(result.status(), 200);
      return (await result.json()).id;
    }
    const sent = await invite(C, org);
    await invite(D, other);
    await a.goto(origin + '/dashboard');
    await a.locator('[data-inbox]').filter({ hasText: '2' }).waitFor();
    await a.tap('[data-inbox]');
    await a.locator('[data-unread="2"]').waitFor();
    assert.equal(await a.locator('article').count(), 2);
    await a.screencast.start({
      path: out + '/inbox.webm',
      size: { width: 768, height: 900 },
    });
    for (const width of [320, 390, 768, 1024, 1440]) {
      await a.setViewportSize({ width, height: 850 });
      await shot(a, 'inbox-' + width);
    }
    await a.setViewportSize({ width: 390, height: 850 });
    await a.getByText('English', { exact: true }).click();
    await a.getByText('Unread · 2', { exact: true }).waitFor();
    await shot(a, 'english');
    await a.getByText('中文', { exact: true }).click();
    const tab = await a.context().newPage();
    await tab.goto(origin + '/dashboard');
    const badge = tab.locator('[data-inbox]');
    await badge.filter({ hasText: '2' }).waitFor();
    await a.uncheck('[name=badges]');
    await a
      .locator('fieldset:not([disabled]) input[name=badges]:not(:checked)')
      .waitFor();
    const stamp = performance.now();
    for (const second of [0, 5, 15]) {
      await tab.waitForTimeout(
        Math.max(0, second * 1000 - (performance.now() - stamp)),
      );
      const value = await badge.innerText();
      console.log(
        'badge',
        second,
        Math.round(performance.now() - stamp),
        value.includes('2'),
      );
      if (second === 15)
        assert.ok(!value.includes('2') && !value.includes('—'));
    }
    await tab.reload();
    await tab.getByText('联系通知', { exact: true }).waitFor();
    await a.reload();
    await a.locator('[data-unread="2"]').waitFor();
    assert.equal(await a.isChecked('[name=badges]'), false);
    await tab.goto(origin + '/account');
    await tab.getByRole('button', { name: '退出登录' }).click();
    await tab.waitForURL('**/login');
    await tab.fill('[name=email]', 'user-a@example.invalid');
    await tab.fill('[name=password]', TEST_PASSWORD);
    await tab.press('[name=password]', 'Enter');
    await tab.waitForURL('**/dashboard');
    await tab.getByText('联系通知', { exact: true }).waitFor();
    await tab.close();
    await a.goto(mail);
    await a.locator('[data-unread="2"]').waitFor();
    assert.equal(await a.isChecked('[name=badges]'), false);
    await a.check('[name=badges]');
    await a
      .locator('fieldset:not([disabled]) input[name=badges]:checked')
      .waitFor();
    await a.getByText('English', { exact: true }).click();
    await a.getByText('Confirmed', { exact: true }).waitFor();
    await a.getByText('中文', { exact: true }).click();
    await a.getByText('操作已确认', { exact: true }).waitFor();
    await click(a, 'mark');
    await a.locator('[data-unread="1"]').waitFor();
    await click(a, 'readAll');
    await a.locator('[data-unread="0"]').waitFor();
    await a.uncheck('[name=badges]');
    await a
      .locator('fieldset:not([disabled]) input[name=badges]:not(:checked)')
      .waitFor();
    const card = a.locator('article').filter({ hasText: profile.zh });
    let lost = false;
    await a.route('**/api/talent', async (route) => {
      if (
        !lost &&
        route.request().postDataJSON().payload?.action === 'respond'
      ) {
        lost = true;
        const result = await route.fetch();
        assert.equal(result.status(), 200);
        return route.abort('connectionfailed');
      }
      return route.continue();
    });
    await card.locator('[data-do=DECLINED]').tap();
    await click(a, 'reconcile');
    await card.getByText('已拒绝').waitFor();
    assert.ok(lost);
    assert.equal(
      await db.sql("SELECT count(*) FROM inbox.receipts WHERE op='respond'"),
      '1',
    );
    console.log('lost acknowledgement recovered');
    await a.screencast.stop();
    await open(C.p, org);
    await C.p.locator('[data-state=DECLINED]').waitFor();
    assert.equal(await C.p.locator('article').count(), 1);
    assert.ok(!(await C.p.locator('body').innerText()).includes('RiverDemo'));
    await D.p.goto(mail + '?org=' + org);
    await D.p.getByText(/当前账户没有此操作权限/).waitFor();
    assert.equal(await D.p.locator('article').count(), 0);
    await open(D.p, other);
    await click(D.p, 'withdraw');
    await click(D.p, 'cancel');
    await click(D.p, 'withdraw');
    await click(D.p, 'confirm');
    await D.p.locator('[data-state=WITHDRAWN]').waitFor();
    await a.locator('[data-state=WITHDRAWN]').waitFor();
    await card.locator('[data-do=block]').tap();
    await click(a, 'confirm');
    await a.locator('[data-do=unblock]').waitFor();
    await a.uncheck('[name=accepting]');
    await click(a, 'confirm');
    await a
      .locator('fieldset:not([disabled]) input[name=accepting]:not(:checked)')
      .waitFor();
    await shot(a, 'blocked');
    await a.goto(origin + '/dashboard/talent');
    await a.click('[data-action=withdraw]');
    await a.getByText('确认退出', { exact: true }).click();
    await a.locator('[data-state=WITHDRAWN]').waitFor();
    await Promise.all([A, B, C, D, R].map(({ p }) => p.goto('about:blank')));
    await service.restart();
    await open(B.p, org);
    await B.p.locator('[data-state=DECLINED]').waitFor();
    const history = await B.p.locator('article').innerText();
    assert.ok(history.includes(sent.slice(0, 8)));
    assert.ok(!/RiverDemo|HIDDEN-MARKER/.test(history));
    await shot(B.p, 'terminal');
    await a.goto(mail);
    await a.locator('[data-do=unblock]').waitFor();
    assert.equal(await a.isChecked('[name=accepting]'), false);
    assert.equal(await a.isChecked('[name=badges]'), false);
    await click(a, 'unblock');
    await a.locator('[data-do=unblock]').waitFor({ state: 'detached' });
    await B.api('remove', { org, tag: 'C' });
    await C.p.goto(mail + '?org=' + org);
    await C.p.getByText(/当前账户没有此操作权限/).waitFor();
    assert.deepEqual(errors, []);
  },
);
