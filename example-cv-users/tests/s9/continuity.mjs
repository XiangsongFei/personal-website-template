import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import { enterpriseApp } from '../../scripts/s9/app.mjs';
import { TEST_PASSWORD } from '../auth-fixture.mjs';
import { randomUUID } from 'node:crypto';

test('same Worker: private text, public S5 site, multiple tabs and enterprise boundaries', async (t) => {
  const service = await enterpriseApp(39183, 30);
  const { origin } = service;
  let browser;
  t.after(async () => {
    try {
      await browser?.close();
    } finally {
      await service.close();
    }
  });
  browser = await chromium.launch();
  const ctx = await browser.newContext({ locale: 'zh-CN' });
  const p = await ctx.newPage();
  p.setDefaultTimeout(12000);
  let scope;
  p.on('request', (r) => {
    if (r.url() === origin + '/api/talent')
      scope = r.headers()['x-workspace-draft-scope'];
  });
  await p.goto(origin + '/login');
  await p.fill('[name=email]', 'user-a@example.invalid');
  await p.fill('[name=password]', TEST_PASSWORD);
  await p.click('.account-form button[type=submit]');
  await p.waitForURL('**/dashboard');
  await p.goto(origin + '/dashboard/editor#profile');
  const name = '合成星桥';
  for (const [locale, value] of [
    ['zh', name],
    ['en', 'Star bridge'],
  ])
    await p
      .locator('[data-edit-field="name"][data-edit-locale="' + locale + '"]')
      .fill(value);
  await p.locator('.editor-save').click();
  await p
    .locator('.editor-change-summary')
    .getByText(/已保存草稿/)
    .first()
    .waitFor();
  await p.goto(origin + '/dashboard/website');
  await p.locator('[data-release-phase=ready]').waitFor();
  await p.fill('#release-slug', 'synthbridge');
  await p
    .locator('.text-release')
    .getByRole('button', { name: '发布网站', exact: true })
    .click();
  const dialog = p.locator('dialog.publication-review');
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: '发布网站', exact: true }).click();
  await p.getByText('操作已确认。', { exact: true }).waitFor();
  const read = async () => {
    const r = await p.request.get(origin + '/s8-site/synthbridge');
    assert.equal(r.status(), 200);
    const body = await r.text();
    assert.ok(body.includes(name));
    return body.match(/<h1[^>]*>[^<]*<\/h1>/u)?.[0];
  };
  const before = await read();
  assert.ok(before);
  await p.goto(origin + '/dashboard/talent');
  await p.locator('[data-state=NOT_JOINED]').waitFor();
  await p.click('[data-step="1"]');
  await p.click('[data-action=sources]');
  await p.locator('.s8-source').filter({ hasText: name }).click();
  assert.equal(await p.inputValue('#s8-name'), name);
  await p.fill('#s8-title', 'Frontend');
  await p.check('[data-show=title]');
  await p.click('[data-action=save]');
  await p.locator('[data-state=DRAFT]').waitFor();
  const send = async (data, status = 200) => {
    const result = await p.request.post(origin + '/api/talent', {
      headers: { 'X-Workspace-Draft-Scope': scope, Origin: origin },
      data,
    });
    assert.equal(result.status(), status);
    return result.json();
  };
  await send({ action: 'search', page: 0, filters: {} }, 403);
  const first = await send({ action: 'read' });
  await send({
    site: first.site,
    action: 'confirm',
    revision: first.revision,
    agree: true,
    search: true,
    contact: false,
    request: randomUUID(),
  });
  const tab = await ctx.newPage();
  await tab.goto(origin + '/dashboard/enterprise');
  await tab.locator('[data-org]').waitFor();
  const profile = {
    zh: '双标签',
    en: 'Two tabs',
    industry: 'Test',
    size: '10',
    city: '上海',
    website: '',
    about: 'Synthetic',
    responsibility: 'HR',
  };
  const create = () =>
    send({
      action: 'enterprise',
      payload: { action: 'create', request: randomUUID(), profile },
    });
  const one = await create();
  const two = await create();
  const submit = () => ({
    action: 'enterprise',
    payload: {
      action: 'submit',
      org: one.org,
      request: randomUUID(),
      revision: 1,
    },
  });
  await send(submit());
  await send(submit(), 409);
  await tab.reload();
  await tab.locator('[data-company]').first().waitFor();
  assert.equal(await tab.locator('[data-company]').count(), 2);
  await tab.selectOption('[data-org]', one.org);
  await tab.locator('[data-company-state=PENDING]').waitFor();
  await tab.selectOption('[data-org]', two.org);
  await tab.locator('[data-company-state=DRAFT]').waitFor();
  const active = await send({ action: 'read' });
  assert.deepEqual(active.fields, { title: 'Frontend' });
  await send({
    action: 'withdraw',
    request: randomUUID(),
    site: first.site,
    revision: active.revision,
  });
  assert.equal(await read(), before);
});
