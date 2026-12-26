import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import { app } from '../../scripts/s8/app.mjs';
import { TEST_PASSWORD } from '../auth-fixture.mjs';
test('emulated touch, keyboard, single leave confirmation, denial and expiration', async (t) => {
  const service = await app(38287);
  let b;
  t.after(async () => {
    try {
      await b?.close();
    } finally {
      await service.close();
    }
  });
  b = await chromium.launch();
  const p = await b.newPage({
    viewport: { width: 390, height: 730 },
    isMobile: true,
    hasTouch: true,
    locale: 'zh-CN',
  });
  p.setDefaultTimeout(12000);
  await p.goto(service.origin + '/login');
  await p.fill('[name=email]', 'user-a@example.invalid');
  await p.fill('[name=password]', TEST_PASSWORD);
  await p.locator('[name=password]').press('Enter');
  await p.waitForURL('**/dashboard');
  const talent = service.origin + '/dashboard/talent';
  await p.goto(talent);
  await p.tap('#s8-roles');
  const now = performance.now();
  await p.keyboard.type('Frontend');
  await p.keyboard.press('Tab');
  assert.equal(await p.inputValue('#s8-roles'), 'Frontend');
  console.log('eight keys and tab ms', Math.round(performance.now() - now));
  for (const locator of ['.s8-actions', '[data-action=save]']) {
    assert.ok(
      await p
        .locator(locator)
        .evaluate(
          (el) => !['fixed', 'sticky'].includes(getComputedStyle(el).position),
        ),
    );
  }
  await p.tap('[data-more=preferences]>summary');
  await p.fill('#s8-years', '5');
  await p.locator('#s8-years').scrollIntoViewIfNeeded();
  assert.ok(
    await p.locator('#s8-years').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return (
        document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el
      );
    }),
  );
  const d = [];
  p.on('dialog', async (dialog) => {
    d.push(dialog.type());
    if (d.length === 1) await dialog.dismiss();
    else await dialog.accept();
  });
  await p.getByRole('button', { name: '打开导航' }).click();
  const target = p.locator('#dashboard-mobile-navigation a[href="/dashboard"]');
  await target.click();
  assert.equal(await p.inputValue('#s8-roles'), 'Frontend');
  await target.click();
  await p.waitForURL('**/dashboard');
  assert.deepEqual(d, ['confirm', 'confirm']);
  await p.goto(talent + '/search');
  await p.getByText(/当前账户无企业检索权限/).waitFor();
  assert.equal(await p.locator('[name=q]').count(), 0);
  await p.goto(talent);
  await p.locator('[data-state]').waitFor();
  await p.waitForLoadState('networkidle');
  p.on('response', (r) => {
    if (r.status() >= 400) console.log(new URL(r.url()).pathname, r.status());
  });
  await p.context().clearCookies();
  await p.click('[data-action=save]');
  await p.getByRole('link', { name: '重新登录' }).waitFor();
  await p.getByText('English', { exact: true }).click();
  await p.getByText(/Session expired/).waitFor();
});
