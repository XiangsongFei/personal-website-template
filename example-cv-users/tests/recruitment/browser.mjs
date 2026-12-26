import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import { setup, origin } from './worker.mjs';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

const output = process.env.NIGHT_SHOTS ?? '.runtime/recruitment';
mkdirSync(output, { recursive: true });
const press = (p, name) => p.getByRole('button', { name, exact: true }).click();

export async function browse(t) {
  const f = await setup(t);
  await f.open();
  const browser = await chromium.launch({
    args: [
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-background-networking',
    ],
  });
  const errors = [];
  const redirects = new WeakMap();
  t.after(async () => {
    await browser.close();
    assert.deepEqual(errors, []);
  });
  const account = async (tag, width = 390) => {
    const ctx = await browser.newContext({
      locale: 'zh-CN',
      serviceWorkers: 'block',
      viewport: { width, height: 900 },
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(16000);
    page.on('pageerror', (e) => errors.push(e.name));
    // There is no network fallback. Even the production-shaped URL is dispatched
    // inside the local Workers runtime. Auth and REST use the socket-only fixture.
    await ctx.route('**/*', async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== origin) {
        errors.push('denied-origin');
        return route.abort();
      }
      const headers = await req.allHeaders();
      delete headers['accept-encoding'];
      const method = req.method();
      const response = await f.mf.dispatchFetch(req.url(), {
        method,
        redirect: 'manual',
        headers,
        ...(req.postDataBuffer() ? { body: req.postDataBuffer() } : {}),
      });
      if (
        url.pathname === '/dashboard/recruitment' &&
        response.status >= 300 &&
        response.status < 400
      ) {
        redirects.set(page, {
          status: response.status,
          location: response.headers.get('location'),
        });
      }
      const out = Object.fromEntries(response.headers);
      delete out['set-cookie'];
      delete out['content-encoding'];
      delete out['content-length'];
      for (const line of response.headers.getSetCookie()) {
        const [item] = line.split(';'),
          i = item.indexOf('=');
        await ctx.addCookies([
          {
            name: item.slice(0, i),
            value: item.slice(i + 1),
            url: origin,
            secure: true,
            httpOnly: true,
            sameSite: 'Lax',
            ...(line.includes('Max-Age=0;') ? { expires: 1 } : {}),
          },
        ]);
      }
      const body = Buffer.from(await response.arrayBuffer());
      await route.fulfill({ status: response.status, headers: out, body });
    });
    await f.login(tag);
    const creds = f.credentials(tag);
    await page.goto(origin + '/login');
    await page.fill('[name=email]', creds.email);
    await page.fill('[name=password]', creds.password);
    await page.press('[name=password]', 'Enter');
    await page.waitForURL('**/dashboard');
    await page.locator('a[href="/dashboard/recruitment"]').click();
    await page.locator('input[data-choice=skills-react]').waitFor();
    return page;
  };
  return { f, browser, account, redirects };
}
async function layout(page, name) {
  for (const width of [320, 360, 390, 430, 768, 1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 910 });
    await page.evaluate(() => document.fonts.ready);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      name + ' ' + width,
    );
    await page.screenshot({
      path: output + '/' + name + '-' + width + '.png',
      fullPage: true,
    });
  }
}
test(
  'production-shaped local UI: account, personal consent, company, human contact and withdrawal',
  { timeout: 200000 },
  async (t) => {
    const { f, account, redirects } = await browse(t);
    const a = await account('app-a');
    await a.check('[data-choice=skills-react]');
    await a.check('[data-choice=skills-sql]');
    await a.check('[data-choice=roles-frontend]');
    await a.click('[data-action=save]');
    await a.locator('[data-show=skills]').waitFor();
    assert.equal(await a.isChecked('[name=search]'), false);
    assert.ok(await a.isDisabled('[data-action=approve]'));
    await a.check('[data-show=skills]');
    await a.check('[name=search]');
    await a.selectOption('[name=contact]', 'on');
    await a.check('[name=agree]');
    await a.click('[data-action=approve]');
    await a.getByRole('heading', { name: '已授权', exact: true }).waitFor();
    await layout(a, 'consent');
    await press(a, 'English');
    await a.getByRole('heading', { name: 'Active', exact: true }).waitFor();
    await layout(a, 'consent-en');
    await press(a, '中文');
    const b = await account('app-b', 1440);
    await press(b, '企业与招聘');
    await b.fill('input[name=org]', 'Orchid');
    await press(b, '创建企业草稿');
    await press(b, '提交审核');
    await b
      .getByText(/待审核 · v2/)
      .first()
      .waitFor();
    const reviewer = await f.account('auditor');
    await f.sql(
      `INSERT INTO cv_recruit.staff VALUES('${reviewer.id}','review',now()+interval '1 hour')`,
    );
    const pending = (await f.post('auditor', { op: 'reviewQueue' }))[0];
    await f.change('auditor', 'approve', {
      org: pending.org,
      revision: pending.revision,
      human: true,
    });
    await press(b, '检索与岗位');
    const first = b.locator('[data-person]').first();
    await first.waitFor();
    assert.ok(!(await first.innerText()).includes('前端工程师'));
    await press(b, '单独复核');
    await press(b, '收藏');
    await b.getByRole('button', { name: '取消收藏' }).waitFor();
    b.once('dialog', (d) => d.accept());
    await press(b, '发起站内意向');
    await press(a, '站内意向');
    await a.getByText(/Orchid · 待回应/).waitFor();
    a.once('dialog', (d) => d.accept());
    await press(a, '拒绝');
    await a.getByText(/Orchid · 已拒绝/).waitFor();
    await press(a, '求职资料');
    a.once('dialog', (d) => d.accept());
    await press(a, '退出人才库');
    await a.getByRole('heading', { name: '已退出', exact: true }).waitFor();
    await first.waitFor({ state: 'detached' });
    assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.intents'), '1');
    for (const p of [a, b]) {
      await p.goto(origin + '/account');
      await press(p, '退出登录');
      await p.waitForURL('**/login');
      // A redirect followed by the browser escapes Playwright's route handler.
      // Observe the actual protected response manually, then route its destination.
      redirects.delete(p);
      const kind = await p.evaluate(() =>
        fetch('/dashboard/recruitment', {
          redirect: 'manual',
          cache: 'no-store',
        }).then((r) => r.type),
      );
      assert.equal(kind, 'opaqueredirect');
      const redirect = redirects.get(p);
      assert.equal(redirect.status, 303);
      const destination = new URL(redirect.location, origin);
      assert.equal(destination.origin, origin);
      assert.equal(destination.pathname, '/login');
      await p.goto(destination.href);
      await p.waitForURL('**/login*');
    }
  },
);
