import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import { TEST_PASSWORD } from '../auth-fixture.mjs';
import { matchingApp } from '../../scripts/s11/app.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

test(
  'an in-flight save locks the new and other draft selectors until its real response arrives',
  { timeout: 60000 },
  async (t) => {
    const service = await matchingApp(45137, 30);
    let browser;
    t.after(async () => {
      try {
        await browser?.close();
      } finally {
        await service.close();
      }
    });
    browser = await chromium.launch();
    const p = await browser.newPage({
      locale: 'zh-CN',
      viewport: { width: 390, height: 840 },
    });
    p.setDefaultTimeout(14000);
    await p.route('**/*', (route) =>
      new URL(route.request().url()).origin === service.origin
        ? route.continue()
        : route.abort(),
    );
    await p.goto(service.origin + '/login');
    await p.fill('[name=email]', 'user-d@example.invalid');
    await p.fill('[name=password]', TEST_PASSWORD);
    await p.press('[name=password]', 'Enter');
    await p.waitForURL('**/dashboard');
    await p.goto(service.origin + '/dashboard/matching');
    const org = await p
      .locator('[data-space] option')
      .last()
      .getAttribute('value');
    await p.selectOption('[data-space]', org);
    const save = p.locator('[data-action=save-job]');
    const create = p.locator('[data-job=new]');
    const saved = p.locator('[data-job]:not([data-job=new])');
    const choose = (name) => saved.filter({ hasText: name });
    await create.waitFor();
    for (const [name, input] of [
      ['First', 'React'],
      ['Second', 'SQL'],
    ]) {
      await create.click();
      await p.fill('[name=job-name]', name);
      await p.fill('#requirement', input);
      await p.click('[data-action=parse]');
      await save.click();
      await choose(name).waitFor();
    }
    await choose('First').click();
    await p.locator('.match-edit > summary').click();
    await p.fill('[name=job-name]', 'First revised');
    const pause = Promise.withResolvers(),
      started = Promise.withResolvers();
    await p.route('**/api/talent', async (route) => {
      if (route.request().postDataJSON()?.payload?.action !== 'save')
        return route.fallback();
      const response = await route.fetch();
      started.resolve(response.status());
      await pause.promise;
      return route.fulfill({ response });
    });
    await save.click();
    try {
      assert.equal(await started.promise, 200);
      assert.ok(
        await choose('Second').isDisabled(),
        'other draft must remain disabled',
      );
      assert.ok(await create.isDisabled(), 'new draft must remain disabled');
    } finally {
      pause.resolve();
    }
    await p.getByText('已保存草稿', { exact: true }).waitFor();
    assert.equal(
      await choose('First revised').getAttribute('aria-pressed'),
      'true',
    );
    await choose('Second').click();
    await p.locator('.match-edit > summary').click();
    assert.equal(await p.inputValue('[name=job-name]'), 'Second');
    await p.reload();
    await p.selectOption('[data-space]', org);
    await choose('First revised').waitFor();
    assert.equal(await saved.count(), 2);
  },
);

test(
  'a transient workspace refresh keeps local edits only; loss of access removes the editor',
  { timeout: 65000 },
  async (t) => {
    const service = await matchingApp(45138, 30);
    let browser;
    t.after(async () => {
      try {
        await browser?.close();
      } finally {
        await service.close();
      }
    });
    browser = await chromium.launch();
    const p = await browser.newPage({ locale: 'zh-CN' });
    p.setDefaultTimeout(11000);
    let mode = 'ok';
    const held = Promise.withResolvers();
    await p.route('**/*', async (route) => {
      const r = route.request();
      if (new URL(r.url()).origin !== service.origin) return route.abort();
      if (
        r.url().endsWith('/api/talent') &&
        r.postDataJSON()?.payload?.action === 'spaces'
      ) {
        if (mode === 'hold') {
          await held.promise;
          return route.abort();
        }
        if (mode === '503' || mode === '403')
          return route.fulfill({
            status: Number(mode),
            contentType: 'application/json',
            body: '{}',
          });
      }
      return route.continue();
    });
    await p.goto(service.origin + '/login');
    await p.fill('[name=email]', 'user-d@example.invalid');
    await p.fill('[name=password]', TEST_PASSWORD);
    await p.press('[name=password]', 'Enter');
    await p.waitForURL('**/dashboard');
    await p.goto(service.origin + '/dashboard/matching');
    const org = await p
      .locator('[data-space] option')
      .last()
      .getAttribute('value');
    await p.selectOption('[data-space]', org);
    const name = p.locator('[name=job-name]'),
      save = p.locator('[data-action=save-job]');
    await name.fill('Offline draft');
    await p.fill('#requirement', 'React 且 SQL');
    await p.click('[data-action=parse]');
    const refresh = () =>
      p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    try {
      for (const kind of ['503', 'hold']) {
        mode = kind;
        await refresh();
        await p
          .getByText(/网络或服务异常/)
          .first()
          .waitFor();
        assert.equal(await name.count(), 1);
        assert.equal(await name.inputValue(), 'Offline draft');
        assert.equal(await save.isDisabled(), true);
        assert.equal(await p.locator('[data-evidence]').count(), 0);
        mode = 'ok';
        if (kind === 'hold') held.resolve();
        await refresh();
        await p.locator('[data-action=save-job]:enabled').waitFor();
        assert.equal(await name.inputValue(), 'Offline draft');
      }
      await save.click();
      await p.getByText('已保存草稿').waitFor();
      await p.click('[data-action=find]');
      await p.locator('[data-match]').first().waitFor();
      mode = '503';
      await refresh();
      await p
        .getByText(/网络或服务异常/)
        .first()
        .waitFor();
      assert.equal(await p.locator('[data-match]').count(), 0);
      mode = '403';
      await refresh();
      await p
        .getByText(/当前账户没有/)
        .first()
        .waitFor();
      assert.equal(await name.count(), 0);
    } finally {
      held.resolve();
    }
  },
);
