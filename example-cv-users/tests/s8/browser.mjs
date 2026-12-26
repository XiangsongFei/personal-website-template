import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { app } from '../../scripts/s8/app.mjs';
import { TEST_PASSWORD, TEST_OTP } from '../auth-fixture.mjs';
import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
const button = (p, name) => p.getByRole('button', { name, exact: true });
const act = (p, name) => p.locator('[data-action=' + name + ']').click();
const state = (p, name) => p.locator('[data-state=' + name + ']').waitFor();
const output = process.env.S8_OUTPUT ?? '.runtime/s8-browser';
mkdirSync(output, { recursive: true });
test(
  'S8 isolated Worker, PostgreSQL, Auth, S5 publication and Chromium',
  { timeout: 180000 },
  async (t) => {
    const service = await app(38181);
    const { origin, worker } = service;
    let b;
    t.after(async () => {
      try {
        await b?.close();
      } finally {
        await service.close();
      }
    });
    b = await chromium.launch();
    console.log('Chromium', b.version());
    const talent = origin + '/dashboard/talent';
    const errors = [];
    const name = '星桥 Echo';
    const email = 'user-c@example.invalid';
    const pages = await Promise.all(
      [1440, 1024, 390].map(async (width) => {
        const p = await b.newPage({
          viewport: { width, height: 900 },
          locale: 'zh-CN',
          serviceWorkers: 'block',
        });
        p.setDefaultTimeout(9500);
        p.on('pageerror', (e) => errors.push(e.message));
        p.on('response', (r) => {
          if (r.status() >= 400)
            console.log('HTTP', r.status(), new URL(r.url()).pathname);
        });
        await p.route('**/*', async (route) => {
          const url = new URL(route.request().url());
          if (url.origin === origin) return route.continue();
          if (url.origin === 'https://starmap.sites.example.test') {
            const res = await worker.dispatchFetch(url.href, {
              headers: { Accept: 'text/html' },
            });
            return route.fulfill({
              status: res.status,
              contentType: 'text/html',
              body: await res.text(),
            });
          }
          errors.push('Unexpected external request');
          return route.abort();
        });
        return p;
      }),
    );
    const [a, h, c] = pages;
    const shot = (p, key) =>
      p.screenshot({ path: output + '/' + key + '.png', fullPage: true });
    async function login(p, id) {
      await p.goto(origin + '/login');
      await p.fill('[name=email]', 'user-' + id + '@example.invalid');
      await p.fill('[name=password]', TEST_PASSWORD);
      await p.click('.account-form button[type=submit]');
      await p.waitForURL('**/dashboard');
    }
    async function logout(p) {
      await p.goto(origin + '/account');
      await button(p, '退出登录').click();
      await p.waitForURL('**/login');
    }
    async function layout(p, key) {
      for (const width of [320, 360, 390, 430, 768, 1024, 1280, 1920, 1440]) {
        await p.setViewportSize({ width, height: 900 });
        await p.evaluate(() => document.fonts.ready);
        assert.ok(
          await p.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          key + width,
        );
        await shot(p, key + '-' + width);
      }
    }
    console.log('register C');
    await c.goto(origin + '/register');
    await c.fill('[name=email]', email);
    for (const field of ['password', 'confirmPassword'])
      await c.fill('[name=' + field + ']', TEST_PASSWORD);
    await c.click('.account-form button[type=submit]');
    await c.waitForURL('**/verify-email**');
    await c.fill('[name=token]', TEST_OTP);
    await c.click('.account-form button[type=submit]');
    await c.waitForURL('**/account');
    await logout(c);
    await login(c, 'c');
    await c.goto(talent);
    await state(c, 'NOT_JOINED');
    await button(c, 'English').click();
    await c.getByRole('heading', { name: 'Talent pool' }).waitFor();
    await shot(c, 'english-empty');
    await button(c, '中文').click();
    console.log('login A/B and publish');
    await login(a, 'a');
    await login(h, 'b');
    await a.goto(origin + '/dashboard/editor#profile');
    for (const [locale, value] of [
      ['zh', name],
      ['en', 'Echo'],
    ])
      await a
        .locator('[data-edit-field="name"][data-edit-locale="' + locale + '"]')
        .fill(value);
    await a.locator('.editor-save').click();
    await a
      .locator('.editor-change-summary')
      .getByText(/已保存草稿/)
      .first()
      .waitFor();
    await a.goto(origin + '/dashboard/website');
    await a.locator('[data-release-phase=ready]').waitFor();
    await a.fill('#release-slug', 'starmap');
    await button(a.locator('.text-release'), '发布网站').click();
    const dialog = a.locator('dialog.publication-review');
    await dialog.getByRole('checkbox').check();
    await button(dialog, '发布网站').click();
    await a.getByText('操作已确认。', { exact: true }).waitFor();
    const visitor = async () => {
      const res = await c.goto('https://starmap.sites.example.test/');
      assert.equal(res.status(), 200);
      assert.equal(await c.locator('h1').innerText(), name);
      await c.getByText(name, { exact: true }).first().waitFor();
      return c.locator('body').innerText();
    };
    const before = await visitor();
    console.log('open talent');
    await a.goto(origin + '/dashboard');
    await a
      .locator('.dashboard-sidebar a[href="/dashboard/talent"]')
      .press('Enter');
    await state(a, 'NOT_JOINED');
    await a.screencast.start({
      path: output + '/consent.webm',
      size: { width: 1440, height: 900 },
    });
    await a.click('[data-step="1"]');
    await act(a, 'sources');
    await a.locator('.s8-source').filter({ hasText: name }).click();
    assert.equal(await a.inputValue('#s8-name'), name);
    await a.setViewportSize({ width: 390, height: 844 });
    await a.locator('[data-more=summary] > summary').click();
    await a.locator('#s8-skills + details summary').click();
    await button(a, 'React').click();
    await button(a, 'SQL').click();
    assert.equal(await a.inputValue('#s8-skills'), 'React, SQL');
    for (const [key, value] of Object.entries({
      roles: 'Frontend',
      cities: '上海, 北京',
      type: '全职',
      title: '星图研究员',
      summary: '为城市绘制无障碍地图。'.repeat(50),
      education: '虚构校园',
      experience: '星光实验室',
      website: 'https://starmap.sites.example.test',
      projects: 'PrivateMarker',
    })) {
      await a.click(
        ['roles', 'type', 'cities'].includes(key)
          ? '[data-step="0"]'
          : '[data-step="1"]',
      );
      await a.fill('#s8-' + key, value);
    }
    for (const key of [
      'name',
      'roles',
      'cities',
      'type',
      'title',
      'summary',
      'education',
      'skills',
      'experience',
      'website',
    ]) {
      await a.click(
        ['roles', 'type', 'cities'].includes(key)
          ? '[data-step="0"]'
          : '[data-step="1"]',
      );
      await a.check('[data-show=' + key + ']');
    }
    let saves = 0;
    const countSave = (req) => {
      if (
        req.url() === origin + '/api/talent' &&
        req.postDataJSON().action === 'save'
      )
        saves++;
    };
    a.on('request', countSave);
    await a.locator('[data-action=save]').evaluate((btn) => {
      btn.click();
      btn.click();
    });
    await state(a, 'DRAFT');
    assert.equal(saves, 1);
    a.off('request', countSave);
    await a.reload();
    await state(a, 'DRAFT');
    assert.equal(await a.inputValue('#s8-name'), name);
    const join = async () => {
      await act(a, 'preview');
      assert.equal(await a.locator('input[type=radio]:checked').count(), 0);
      assert.ok(await a.locator('[data-action=confirm]').isDisabled());
      await a.check('[name=search][value=yes]');
      await a.check('[name=contact][value=yes]');
      await a.check('#s8-agree');
      await act(a, 'confirm');
      await state(a, 'ACTIVE');
    };
    await layout(a, 'draft');
    await join();
    await shot(a, 'active');
    await a.screencast.stop();
    console.log('search');
    await h.goto(talent);
    await h.locator('a[href="/dashboard/talent/search"]').click();
    await h.locator('[data-detail]').first().waitFor();
    const ids = () =>
      h
        .locator('[data-detail]')
        .evaluateAll((nodes) => nodes.map((n) => n.dataset.detail));
    const firstPage = await ids();
    await button(h, '下一页').click();
    await h.getByText(/已是末页/).waitFor();
    const secondPage = await ids();
    assert.ok(secondPage.length > 0);
    assert.ok(!secondPage.some((id) => firstPage.includes(id)));
    await button(h, '上一页').click();
    await h.getByText(/还有下一页/).waitFor();
    assert.deepEqual(await ids(), firstPage);
    await layout(h, 'search');
    await h.setViewportSize({ width: 390, height: 844 });
    await h.locator('.s8-filter-toggle').click();
    await h.locator('.s8-advanced > summary').click();
    await h.fill('[name=min]', '8');
    await h.fill('[name=max]', '2');
    assert.ok(await button(h, '搜索').isDisabled());
    await h.getByRole('alert').waitFor();
    await button(h, '清空').click();
    await h.locator('.s8-filter-toggle').click();
    await h.locator('.s8-advanced > summary').click();
    await h.fill('[name=q]', 'ZeroMatches');
    await button(h, '搜索').click();
    await h.getByText(/没有匹配/).waitFor();
    console.log(
      '390 empty height',
      await h.evaluate(() => document.documentElement.scrollHeight),
    );
    await shot(h, 'empty390');
    await h.locator('.s8-chip').click();
    await h.getByText(/本页 12/).waitFor();
    await h.setViewportSize({ width: 1440, height: 900 });
    await h.fill('[name=q]', 'echo');
    await h.fill('[name=cities]', '上海');
    await h.fill('[name=skills]', 'sql');
    const find = async () => {
      await button(h, '搜索').click();
      await h.locator('[data-results]').getByText(name).waitFor();
    };
    await find();
    const summary = h.locator('[data-results] details.s8-description');
    await summary.locator('summary').press('Enter');
    assert.equal(
      await summary.locator('p').innerText(),
      '为城市绘制无障碍地图。'.repeat(50),
    );
    await summary.locator('summary').press('Enter');
    assert.equal(await summary.locator('p').isVisible(), false);
    await h.locator('[data-detail]').click();
    await h.getByRole('heading', { name: '授权详情' }).waitFor();
    await h
      .locator('[data-results] article:only-child')
      .getByText('星光实验室')
      .waitFor();
    assert.equal(await h.locator('[data-results] article').count(), 1);
    const local = await h.request.get(
      origin + (await h.locator('[data-results] a').getAttribute('href')),
    );
    assert.equal(local.status(), 200);
    assert.ok((await local.text()).includes(name));
    assert.ok(!(await h.locator('body').innerText()).includes('PrivateMarker'));
    await shot(h, 'detail');
    await h.getByText('接受站内联系').waitFor();
    await act(a, 'revoke');
    await a.locator('[data-action=revoke]').waitFor({ state: 'detached' });
    await h.evaluate(() =>
      document.dispatchEvent(new Event('visibilitychange')),
    );
    await h.getByText('暂不接受联系').waitFor();
    await act(a, 'pause');
    await state(a, 'PAUSED');
    const empty = () => h.getByText(/没有匹配/).waitFor();
    await h.evaluate(() =>
      document.dispatchEvent(new Event('visibilitychange')),
    );
    await empty();
    await button(h, '返回列表').click();
    await empty();
    await join();
    await find();
    await act(a, 'withdraw');
    await button(a, '取消').click();
    await state(a, 'ACTIVE');
    await act(a, 'withdraw');
    await button(a, '确认退出').click();
    await state(a, 'WITHDRAWN');
    await button(h, '搜索').click();
    await empty();
    assert.equal(await visitor(), before);
    console.log('access denial, offline, switch');
    await a.goto(talent + '/search');
    await a.getByText(/当前账户无企业检索权限/).waitFor();
    assert.equal(await a.locator('[name=q]').count(), 0);
    await a.goto(talent);
    await state(a, 'WITHDRAWN');
    await a.route('**/api/talent', (route) => route.abort('connectionfailed'), {
      times: 1,
    });
    await act(a, 'save');
    await a.getByText(/网络或服务异常/).waitFor();
    await logout(a);
    await login(a, 'c');
    await a.goto(talent);
    await state(a, 'NOT_JOINED');
    assert.equal(await a.inputValue('#s8-name'), '');
    await a.waitForLoadState('networkidle');
    assert.deepEqual(errors, []);
  },
);
