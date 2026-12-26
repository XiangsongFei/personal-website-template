import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import { jointApp } from '../../scripts/s10/app.mjs';
import { TEST_PASSWORD } from '../auth-fixture.mjs';
test('emulated 390 CSS px touch and real Chromium keyboard: no covered target, normal paging', async (t) => {
  const service = await jointApp(40184, 300);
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
    locale: 'zh-CN',
    viewport: { width: 390, height: 740 },
    isMobile: true,
    hasTouch: true,
  });
  p.setDefaultTimeout(13000);
  await p.goto(service.origin + '/login');
  await p.fill('[name=email]', 'user-d@example.invalid');
  await p.fill('[name=password]', TEST_PASSWORD);
  await p.press('[name=password]', 'Enter');
  await p.waitForURL('**/dashboard');
  await p.goto(service.origin + '/dashboard/enterprise');
  await p.tap('[data-company]');
  await p.tap('[data-panel=search]');
  await p.locator('[data-detail]').first().waitFor();
  assert.equal(await p.locator('[data-org]').isVisible(), false);
  await p.tap('.hr-compact');
  assert.equal(await p.locator('[data-org]').isVisible(), true);
  await p.tap('.hr-compact');
  await p.tap('.s8-filter-toggle');
  await p.tap('[name=cities]');
  await p.setViewportSize({ width: 390, height: 430 });
  await p.locator('[name=cities]').scrollIntoViewIfNeeded();
  assert.ok(
    await p.locator('[name=cities]').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return (
        document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el
      );
    }),
  );
  const samples = [];
  for (let i = 0; i < 20; i++) {
    await p.fill('[name=cities]', '');
    const start = performance.now();
    await p.keyboard.type('Singapore');
    await p.keyboard.press('Tab');
    assert.equal(await p.inputValue('[name=cities]'), 'Singapore');
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  console.log(
    'KEYBOARD',
    JSON.stringify({
      n: 20,
      median: (samples[9] + samples[10]) / 2,
      p95: samples[18],
    }),
  );
  await p.press('[name=cities]', 'Enter');
  await p.getByText(/城市 · Singapore/).waitFor();
  await p.setViewportSize({ width: 390, height: 740 });
  await p.locator('[data-detail]').first().waitFor();
  const ids = () =>
    p
      .locator('[data-detail]')
      .evaluateAll((items) => items.map((x) => x.dataset.detail));
  const first = await ids();
  assert.equal(first.length, 12);
  await p.getByRole('button', { name: '下一页' }).tap();
  await p.locator('[data-detail]').first().waitFor();
  const next = await ids();
  assert.equal(next.length, 12);
  assert.ok(!next.some((id) => first.includes(id)));
  await p.getByRole('button', { name: '上一页' }).tap();
  await p.locator('[data-detail]').first().waitFor();
  assert.deepEqual(await ids(), first);
  await p.waitForLoadState('networkidle');
});
