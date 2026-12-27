import { setup } from './worker.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

test('P37 authenticated dashboard and editor hide both careers links when disabled', async t => {
  const f = await setup(t, '');
  const { visit } = await f.session('closed');
  for (const path of ['/dashboard', '/dashboard/editor', '/dashboard/website']) {
    const page = await visit(path);
    assert.equal(page.status, 200, path);
    const html = await page.text();
    assert.ok(html.includes('dashboard-nav-item'), path);
    assert.ok(!html.includes('href="/dashboard/recruitment'), path);
    assert.ok(!html.includes('id="dashboard-careers-title"'), path);
  }
  const route = await visit('/dashboard/recruitment');
  assert.equal(route.status, 404);
  await route.arrayBuffer();
  const out = await visit('/api/account/logout', {});
  assert.ok([200, 303].includes(out.status));
});
