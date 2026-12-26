import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import { enterpriseApp } from '../../scripts/s9/app.mjs';
import { TEST_PASSWORD } from '../auth-fixture.mjs';
import { profile } from './fixture.mjs';
const out = process.env.S9_OUTPUT ?? '.runtime/s9-browser';
mkdirSync(out, { recursive: true });
const op = (p, k) =>
  p
    .locator('[data-op="' + k + '"]')
    .first()
    .click();
const panel = (p, k) => p.locator('[data-panel="' + k + '"]').click();
const shot = (p, key) =>
  p.screenshot({ path: out + '/' + key + '.png', fullPage: true });
const waitState = (p, k) =>
  p.locator('[data-company-state="' + k + '"]').waitFor();
const waitReady = (p) => p.locator('[data-org]').waitFor();
const state = (p, k) => p.locator('[data-state="' + k + '"]').waitFor();
const synthetic = '青桥 Orbit';
test(
  'joint synthetic workspaces, review, hiring permissions, isolation, revocation and restart',
  { timeout: 240000 },
  async (t) => {
    const service = await enterpriseApp(39181, 30);
    const { origin } = service;
    const url = origin + '/dashboard/enterprise';
    let browser;
    t.after(async () => {
      try {
        await browser?.close();
      } finally {
        await service.close();
      }
    });
    browser = await chromium.launch();
    const errors = [];
    const login = async (tag, width = 1440) => {
      const context = await browser.newContext({
        locale: 'zh-CN',
        viewport: { width, height: 900 },
        serviceWorkers: 'block',
      });
      const p = await context.newPage();
      p.setDefaultTimeout(12000);
      p.on('pageerror', (e) => errors.push(e.message));
      p.on('response', (r) => {
        if (r.status() >= 400)
          console.log(tag, r.status(), new URL(r.url()).pathname);
      });
      await p.route('**/*', (r) => {
        if (new URL(r.request().url()).origin === origin) return r.continue();
        errors.push('external');
        return r.abort();
      });
      await p.goto(origin + '/login');
      await p.fill(
        '[name=email]',
        'user-' + tag.toLowerCase() + '@example.invalid',
      );
      await p.fill('[name=password]', TEST_PASSWORD);
      await p.click('.account-form button[type=submit]');
      await p.waitForURL('**/dashboard');
      await p.locator('a[href="/dashboard/enterprise"]').click();
      if (tag === 'F') await p.getByText(/当前账户没有此操作权限/).waitFor();
      else await waitReady(p);
      return p;
    };
    async function layout(p, key) {
      for (const width of [320, 390, 768, 1024, 1440]) {
        await p.setViewportSize({ width, height: 900 });
        await p.evaluate(() => document.fonts.ready);
        assert.ok(
          await p.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          key + width,
        );
        await shot(p, key + width);
      }
    }
    console.log('create');
    const b = await login('B', 390);
    await op(b, 'new');
    for (const [key, value] of Object.entries(profile))
      await b.fill('[name=' + key + ']', value);
    await b.context().setOffline(true);
    await b
      .getByText(/网络或服务异常/)
      .first()
      .waitFor();
    await b.context().setOffline(false);
    await b.locator('[name=zh]').waitFor();
    assert.equal(await b.inputValue('[name=zh]'), profile.zh);
    await b.getByText('预览资料', { exact: true }).click();
    await shot(b, 'company');
    await op(b, 'save-company');
    await waitState(b, 'DRAFT');
    await op(b, 'submit');
    await waitState(b, 'PENDING');
    assert.equal(await b.locator('[data-panel=search]').count(), 0);
    const r = await login('R');
    assert.ok(await r.locator('[data-op=reject]').isDisabled());
    await r.fill('[name=reason]', '请补充招聘说明');
    await op(r, 'reject');
    await r.locator('[data-ticket=review]').waitFor({ state: 'detached' });
    async function enter(p) {
      await p.goto(url);
      await p.locator('[data-company]').first().click();
    }
    await enter(b);
    await waitState(b, 'REJECTED');
    await b.getByText(/请补充招聘说明/).waitFor();
    await shot(b, 'rejection');
    await panel(b, 'profile');
    await b.fill('[name=about]', 'Synthetic revised studio');
    await op(b, 'save-company');
    await waitState(b, 'DRAFT');
    await op(b, 'submit');
    await waitState(b, 'PENDING');
    await r.reload();
    await r.locator('[data-ticket=review]').waitFor();
    await shot(r, 'queue');
    await op(r, 'approve');
    await r.locator('[data-ticket=review]').waitFor({ state: 'detached' });
    await enter(b);
    await waitState(b, 'VERIFIED');
    await b.screencast.start({
      path: out + '/organization.webm',
      size: { width: 1440, height: 900 },
    });
    await panel(b, 'members');
    await b.fill('[name=member]', 'C');
    await op(b, 'invite');
    await b.getByText(/C · 招聘 HR · 待回应/).waitFor();
    const c = await login('C', 768);
    await op(c, 'ACCEPTED');
    await waitState(c, 'VERIFIED');
    await panel(c, 'members');
    assert.equal(await c.locator('[data-op=invite]').count(), 0);
    await enter(b);
    await panel(b, 'members');
    await b.locator('[data-member=C]').waitFor();
    await layout(b, 'members');
    await b.screencast.stop();
    console.log('actors');
    const e = await login('E', 390);
    await e.locator('[data-company]').click();
    await waitState(e, 'DRAFT');
    assert.equal(await e.locator('[data-panel=search]').count(), 0);
    const f = await login('F');
    assert.equal(await f.locator('[data-org]').count(), 0);
    const d = await login('D', 1024);
    await d.locator('[data-company]').click();
    await panel(d, 'saved');
    await d.getByText('暂无可见收藏').waitFor();
    const a = await login('A', 390);
    await a.locator('.hr header a[href="/dashboard/talent"]').click();
    await state(a, 'NOT_JOINED');
    await a.fill('#s8-roles', 'Frontend');
    await a.check('[data-show=roles]');
    await a.click('[data-step="1"]');
    await a.fill('#s8-name', synthetic);
    await a.check('[data-show=name]');
    await a.locator('[data-more=summary]>summary').click();
    await a.fill('#s8-projects', 'DO_NOT_DISCLOSE');
    await a.click('[data-action=save]');
    await state(a, 'DRAFT');
    await a.click('[data-action=preview]');
    await a.check('[name=search][value=yes]');
    await a.check('[name=contact][value=yes]');
    await a.check('#s8-agree');
    await a.click('[data-action=confirm]');
    await state(a, 'ACTIVE');
    console.log('search');
    await panel(c, 'search');
    await c.locator('[data-detail]').first().waitFor();
    await c.fill('[name=q]', 'orbit');
    await c.locator('.s8-search button[type=submit]').click();
    await c.getByText('本页 1 · 已是末页').waitFor();
    await c.locator('[data-detail]').click();
    await c.getByRole('heading', { name: '授权详情' }).waitFor();
    await c.getByText(synthetic, { exact: true }).waitFor();
    assert.ok(
      !(await c.locator('body').innerText()).includes('DO_NOT_DISCLOSE'),
    );
    await op(c, 'saveTalent');
    await c.locator('[data-op=unsave]').waitFor();
    await op(c, 'unsave');
    await c.locator('[data-op=saveTalent]').waitFor();
    await op(c, 'saveTalent');
    await c.locator('[data-op=unsave]').waitFor();
    await layout(c, 'detail');
    await op(c, 'intent');
    await c.locator('fieldset:not([disabled]) [data-op=unsave]').waitFor();
    await panel(b, 'saved');
    await b.getByText(synthetic).waitFor();
    await enter(d);
    await panel(d, 'saved');
    await d.getByText('暂无可见收藏').waitFor();
    await a.goto(url);
    await a.locator('[data-ticket=respond]').waitFor();
    await shot(a, 'inbox');
    await op(a, 'ACCEPTED');
    await a.getByText('已接受').waitFor();
    await panel(c, 'sent');
    await c.getByText(/已接受/).waitFor();
    console.log('restart');
    await Promise.all([a, b, c, d, e, f, r].map((p) => p.goto('about:blank')));
    await service.restart();
    await enter(c);
    await panel(c, 'saved');
    await c.getByText(synthetic).waitFor();
    await c.getByRole('button', { name: 'English' }).click();
    await c.getByText('Open to in-app contact').waitFor();
    await shot(c, 'saved-en');
    await c.getByRole('button', { name: '中文' }).click();
    await a.goto(origin + '/dashboard/talent');
    await state(a, 'ACTIVE');
    await a.click('[data-action=revoke]');
    await a.locator('[data-action=revoke]').waitFor({ state: 'detached' });
    await enter(c);
    await panel(c, 'saved');
    await c.getByText('暂不接受联系').waitFor();
    assert.equal(await c.locator('[data-op=intent]').count(), 0);
    await a.click('[data-action=withdraw]');
    await a.getByText('确认退出', { exact: true }).click();
    await state(a, 'WITHDRAWN');
    await enter(c);
    await panel(c, 'saved');
    await c.getByText('暂无可见收藏').waitFor();
    console.log('revoke');
    await enter(b);
    await panel(b, 'members');
    await b.locator('[data-member=C] select').selectOption('VIEWER');
    await b.getByText('C · 只读').waitFor();
    await enter(c);
    await panel(c, 'search');
    await c.locator('[data-detail]').first().waitFor();
    assert.equal(await c.locator('[data-op=saveTalent]').count(), 0);
    await op(b, 'remove');
    await b.locator('[data-member=C]').waitFor({ state: 'detached' });
    await c.goto(url);
    await waitReady(c);
    assert.equal(await c.locator('[data-company]').count(), 0);
    await panel(b, 'settings');
    b.once('dialog', (dialog) => dialog.accept());
    await op(b, 'disable');
    await waitState(b, 'DISABLED');
    assert.equal(await b.locator('[data-panel=search]').count(), 0);
    assert.deepEqual(errors, []);
  },
);
