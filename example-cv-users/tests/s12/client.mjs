import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { TEST_PASSWORD } from '../auth-fixture.mjs';
export async function login(browser, origin, tag, width = 1440) {
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width, height: 940 },
    hasTouch: width < 800,
    serviceWorkers: 'block',
  });
  const p = await context.newPage();
  p.setDefaultTimeout(14000);
  const errors = [];
  let scope;
  p.on('pageerror', (e) => errors.push(e.name));
  await context.route('**/*', (route) => {
    const r = route.request();
    if (new URL(r.url()).origin !== origin) {
      errors.push('outside loopback');
      return route.abort();
    }
    if (r.url() === origin + '/api/talent')
      scope = r.headers()['x-workspace-draft-scope'];
    return route.continue();
  });
  await p.goto(origin + '/login');
  await p.fill(
    '[name=email]',
    'user-' + tag.toLowerCase() + '@example.invalid',
  );
  await p.fill('[name=password]', TEST_PASSWORD);
  await p.press('[name=password]', 'Enter');
  await p.waitForURL('**/dashboard');
  await p.waitForLoadState('networkidle');
  if (!scope) {
    await p.goto(origin + '/dashboard/talent');
    await p.waitForLoadState('networkidle');
  }
  assert.ok(scope);
  async function api(data, status = 200) {
    const r = await p.request.post(origin + '/api/talent', {
      headers: { Origin: origin, 'X-Workspace-Draft-Scope': scope },
      data,
    });
    assert.equal(
      r.status(),
      status,
      tag + ' ' + (data.payload?.op ?? data.action) + ' ' + r.status(),
    );
    assert.match(r.headers()['cache-control'], /no-store/);
    return r.json();
  }
  const command = (action, payload, status) => api({ action, payload }, status);
  const enterprise = (action, fields = {}, status) =>
    command(
      'enterprise',
      {
        action,
        ...fields,
        ...(['home', 'activity'].includes(action)
          ? {}
          : { request: randomUUID() }),
      },
      status,
    );
  return { p, tag, api, command, enterprise, errors };
}
export async function layout(page, out, label) {
  for (const width of [320, 360, 390, 430, 768, 1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 920 });
    await page.evaluate(async () => {
      window.scrollTo(0, 0);
      await document.fonts.ready;
    });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      label + ' ' + width,
    );
    await page.screenshot({
      path: out + '/' + label + '-' + width + '.png',
      fullPage: true,
    });
  }
}
