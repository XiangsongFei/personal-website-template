import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import test from 'node:test';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { request, setup, EMAIL } from '../helpers.mjs';
import { TEST_ORIGIN, TEST_PASSWORD } from '../auth-fixture.mjs';
import { runtime } from '../runtime.mjs';
const output = process.env.NIGHT_SHOTS ?? '.runtime/login-fallback';
mkdirSync(output, { recursive: true });

test('SSR English fallback stays reachable without scripts and the hydrated locale switch replaces it', async (t) => {
  const login = await setup();
  t.after(() => login.mf.dispose());
  const ok = await request(login, 'login', {
    email: EMAIL,
    password: TEST_PASSWORD,
  });
  assert.equal(ok.status, 200);
  const cookies = [...login.jar].map(([k, v]) => k + '=' + v).join('; ');
  let blocked = true;
  const target = runtime({
    outboundService: (req) =>
      blocked
        ? new Response('UNAVAILABLE_FIXTURE', { status: 503 })
        : login.auth.fetch(req),
  });
  t.after(() => target.dispose());
  const chrome = await chromium.launch({
    args: [
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-background-networking',
    ],
  });
  t.after(() => chrome.close());
  for (const javaScriptEnabled of [false, true]) {
    blocked = true;
    const failures = [];
    const ctx = await chrome.newContext({
      javaScriptEnabled,
      viewport: { width: 320, height: 780 },
      serviceWorkers: 'block',
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => failures.push(e.name));
    page.setDefaultTimeout(12000);
    await ctx.route('**/*', async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== TEST_ORIGIN) {
        failures.push('unexpected-origin');
        return route.abort();
      }
      const headers = await req.allHeaders();
      headers.cookie = cookies;
      delete headers['accept-encoding'];
      const r = await target.dispatchFetch(req.url(), {
        method: req.method(),
        redirect: 'manual',
        headers,
        ...(req.postDataBuffer() ? { body: req.postDataBuffer() } : {}),
      });
      const out = Object.fromEntries(r.headers);
      delete out['set-cookie'];
      delete out['content-encoding'];
      delete out['content-length'];
      await route.fulfill({
        status: r.status,
        headers: out,
        body: Buffer.from(await r.arrayBuffer()),
      });
    });
    const first = await page.goto(TEST_ORIGIN + '/dashboard');
    assert.equal(first.status(), 503);
    assert.match(first.headers()['cache-control'], /no-store/);
    const fallback = page.locator('details[lang="en"]');
    const reload = page.locator('a.button-link[href="/dashboard"]');
    await reload.waitFor();
    if (!javaScriptEnabled) {
      await fallback.locator('summary').press('Enter');
      await fallback.locator('a[href="/dashboard"]').waitFor();
      assert.ok(/[a-zA-Z]/.test(await fallback.locator('p').innerText()));
    } else {
      await fallback.waitFor({ state: 'detached' });
      await page.getByRole('button', { name: 'English', exact: true }).click();
      await page.locator('html[lang="en"]').waitFor();
      assert.ok(/[a-zA-Z]/.test(await reload.innerText()));
    }
    assert.doesNotMatch(
      await page.locator('body').innerText(),
      /UNAVAILABLE_FIXTURE|@example\.invalid/,
    );
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    );
    await page.screenshot({
      path:
        output +
        '/fallback-' +
        (javaScriptEnabled ? 'active' : 'noscript') +
        '.png',
    });
    blocked = false;
    const response = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/dashboard' &&
        r.request().isNavigationRequest(),
    );
    await reload.press('Enter');
    assert.equal((await response).status(), 200);
    await page
      .locator('#dashboard-unavailable-title')
      .waitFor({ state: 'detached' });
    await page.waitForLoadState('load');
    await page.goto('about:blank');
    await ctx.unrouteAll({ behavior: 'wait' });
    assert.deepEqual(failures, []);
    await ctx.close();
  }
});
