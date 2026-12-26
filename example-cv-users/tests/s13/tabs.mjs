import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import { platformApp } from '../../scripts/s13/service.mjs';
import { login } from '../s12/client.mjs';
test(
  'two real tabs, duplicate simulated payment, lost acknowledgement and stale job approval',
  { timeout: 90000 },
  async (t) => {
    const service = await platformApp(43183, 30),
      { origin, db } = service;
    let browser;
    t.after(async () => {
      try {
        await browser?.close();
      } finally {
        await service.close();
      }
    });
    browser = await chromium.launch();
    const user = await login(browser, origin, 'D');
    const p = user.p;
    const second = await p.context().newPage();
    second.setDefaultTimeout(12000);
    const plans = origin + '/dashboard/platform';
    await p.goto(plans);
    p.once('dialog', (d) => d.accept());
    await p.locator('[data-op=order]').click();
    await p.locator('[data-order=PENDING]').waitFor();
    await second.goto(plans);
    await second.locator('[data-order=PENDING]').waitFor();
    let lost = false;
    await p.route('**/api/talent', async (route) => {
      if (!lost && route.request().postDataJSON()?.payload?.op === 'pay') {
        lost = true;
        const res = await route.fetch();
        assert.equal(res.status(), 200);
        await route.abort('connectionfailed');
        return;
      }
      return route.fallback();
    });
    for (const tab of [p, second])
      tab.once('dialog', (dialog) => dialog.accept());
    await Promise.all([p, second].map((tab) => tab.click('[data-op=pay]')));
    await p.click('[data-retry]');
    for (const tab of [p, second])
      await tab.locator('[data-plan=pro]').waitFor();
    assert.ok(lost);
    assert.equal(
      await db.sql("SELECT count(*) FROM platform.orders WHERE state='PAID'"),
      '1',
    );
    assert.equal(
      await db.sql('SELECT count(*) FROM platform.subscriptions'),
      '1',
    );
    for (const tab of [p, second]) tab.once('dialog', (d) => d.accept());
    await Promise.all([p, second].map((tab) => tab.click('[data-op=refund]')));
    for (const tab of [p, second]) {
      await tab.locator('[data-order=REFUNDED]').waitFor();
      await tab.locator('[data-plan=free]').waitFor();
    }
    assert.equal(
      await db.sql(
        "SELECT count(*) FROM platform.orders WHERE state='REFUNDED' AND refunded_at IS NOT NULL",
      ),
      '1',
    );
    assert.equal(
      await db.sql(
        'SELECT count(*) FROM platform.subscriptions WHERE ended_at IS NULL',
      ),
      '0',
    );
    const { id: org } = (await user.enterprise('home')).orgs[0];
    const url = origin + '/dashboard/matching?org=' + org;
    await p.goto(url);
    await p.fill('#requirement', 'React or SQL');
    await p.click('[data-action=parse]');
    await p.click('[data-action=save-job]');
    await p.getByText('已保存草稿').waitFor();
    await second.goto(url);
    await second.locator('[data-job]:not([data-job=new])').first().click();
    await second.click('[data-action=find]');
    await second.locator('[data-match]').first().waitFor();
    await p.locator('.match-edit > summary').click();
    await p.selectOption('[data-logic]', 'all');
    await p.click('[data-action=save-job]');
    await p.locator('[data-job]').filter({ hasText: 'v2' }).waitFor();
    await second.getByText(/旧结果已清空/).waitFor();
    assert.equal(await second.locator('[data-match]').count(), 0);
    assert.deepEqual(user.errors, []);
  },
);
