import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import { enterpriseApp } from '../../scripts/s9/app.mjs';
import { TEST_PASSWORD } from '../auth-fixture.mjs';
test('F serial sign-in, hydration, explicit 403 and logout revocation', async (t) => {
  const service = await enterpriseApp(39285, 30);
  let browser;
  t.after(async () => {
    try {
      await browser?.close();
    } finally {
      await service.close();
    }
  });
  browser = await chromium.launch();
  const origin = service.origin;
  const jsOff = await browser.newPage({ javaScriptEnabled: false });
  await jsOff.goto(origin + '/login');
  assert.ok(
    await jsOff.locator('.account-form button[type=submit]').isDisabled(),
  );
  await jsOff.close();
  for (let i = 1; i <= 3; i++) {
    const p = await browser.newPage({ locale: 'zh-CN' });
    p.setDefaultTimeout(13000);
    const statuses = [];
    p.on('response', (r) => {
      if (r.request().method() === 'POST')
        statuses.push([new URL(r.url()).pathname, r.status()]);
    });
    await p.goto(origin + '/login', { waitUntil: 'commit' });
    await p.fill('[name=email]', 'user-f@example.invalid');
    await p.fill('[name=password]', TEST_PASSWORD);
    await p.press('[name=password]', 'Enter');
    await p.waitForURL('**/dashboard');
    await p.goto(origin + '/dashboard/enterprise');
    await p.getByText(/当前账户没有此操作权限/).waitFor();
    assert.ok(
      statuses.some(([path, s]) => path === '/api/account/login' && s === 200),
    );
    assert.ok(
      statuses.some(([path, s]) => path === '/api/talent' && s === 403),
    );
    assert.ok(!statuses.some(([, s]) => s === 405));
    await p.goto(origin + '/account');
    await p.getByRole('button', { name: '退出登录' }).click();
    await p.waitForURL('**/login');
    const res = await p.request.get(origin + '/dashboard/enterprise', {
      maxRedirects: 0,
    });
    assert.equal(res.status(), 303);
    assert.equal(
      await service.db.sql(
        "select count(*) from site_private.local_sessions s join hr.people p on p.uid=s.uid where p.tag='F'",
      ),
      '0',
    );
    console.log(
      'F',
      i,
      'login 200, scope 403, logout redirect 303, zero DB sessions',
    );
    await p.close();
  }
});
