// In-memory component fixture. No production route, authentication or real data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
const out = process.env.STAFF_SHOTS ?? '.runtime/staff';
mkdirSync(out, { recursive: true });
const origin = 'https://console.invalid';
const bundle = await build({
  stdin: {
    loader: 'tsx',
    resolveDir: process.cwd(),
    contents: `
import {createRoot} from 'react-dom/client';
import {UiLocaleProvider} from './app/_components/ui-locale';
import './app/users.css';
import './app/dashboard.css';
import './app/dashboard/talent/talent.css';
import './app/dashboard/matching/matching.css';
import './app/dashboard/recruitment/careers.css';
import {StaffConsole} from './app/dashboard/recruitment/staff-console';
createRoot(document.getElementById('app')).render(<UiLocaleProvider pageTitle="dashboard"><StaffConsole scope="synthetic" enabled={[9,10,13]} duty={location.pathname.slice(1)} /></UiLocaleProvider>);
`,
  },
  plugins: [{
    name: 'in-memory-workspace-navigation',
    setup(ctx) {
      ctx.onResolve({filter:/^vinext\/shims\/navigation$/}, () => ({path:'pathname',namespace:'fixture'}));
      ctx.onLoad({filter:/^pathname$/,namespace:'fixture'}, () => ({contents:'export function usePathname(){return window.location.pathname}'}));
    },
  }],
  bundle: true,
  jsx: 'automatic',
  write: false,
  outdir: 'unused',
  define: { 'process.env.NODE_ENV': '"production"' },
});
const btn = (p, name) => p.getByRole('button', { name, exact: true });
const focus = (p) =>
  p.evaluate(() => {
    for (let i = 0; i < 6; i++) window.dispatchEvent(new Event('focus'));
  });
const uid = (i) => '00000000-0000-4000-a000-' + String(i).padStart(12, '0');
const company = (n = 1) => ({
  org: uid(n),
  revision: 2,
  name: 'Demo Studio ' + n,
  profile: { city: '杭州', responsibility: 'Review example' },
});
const ticket = (n = 1, state = 'open') => ({
  id: uid(n),
  subject: 'access',
  revision: 1,
  state,
  linked: false,
  note: 'Case ' + n,
});
const desk = (cases, more = false) => ({
  cases,
  more,
  metrics: { open: 2, onHold: 0, approved: 3 },
  history: [],
});
async function fixture(t, duty = 'review') {
  const browser = await chromium.launch({
    ...(process.env.RECRUITMENT_BROWSER === 'chrome' ? { channel: 'chrome' } : {}),
    args: [
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND',
    ],
  });
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 860 },
    locale: 'zh-CN',
    serviceWorkers: 'block',
  });
  const errors = [],
    calls = [];
  const s = { duty, queue: [company()], cases: [ticket()], calls };
  t.after(async () => {
    await browser.close();
    assert.deepEqual(errors, []);
  });
  await ctx.route('**/*', async (route) => {
    const req = route.request(),
      u = new URL(req.url());
    if (u.origin !== origin) {
      errors.push('external');
      return route.abort();
    }
    if (req.method() === 'GET' && u.pathname === '/' + duty)
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html lang="zh-CN"><link rel="icon" href="data:,"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="app"></div><script src="/bundle.js"></script></html>',
      });
    if (u.pathname === '/bundle.js')
      return route.fulfill({
        contentType: 'application/javascript',
        body: bundle.outputFiles.find((f) => f.path.endsWith('.js')).text,
      });
    if (
      u.pathname !== '/api/recruitment' ||
      req.method() !== 'POST' ||
      req.headers()['x-workspace-draft-scope'] !== 'synthetic'
    ) {
      errors.push('unexpected');
      return route.abort();
    }
    const cmd = req.postDataJSON();
    calls.push(cmd.op);
    if (s.handle && (await s.handle(route, cmd))) return;
    if (cmd.op === 'modules')
      return route.fulfill({ json: { duty: s.duty, stages: [9, 10, 13] } });
    if (cmd.op === 'reviewQueue' && s.duty === 'review')
      return route.fulfill({ json: s.queue });
    if (cmd.op === 'desk' && s.duty === 'operations')
      return route.fulfill({ json: desk(s.cases) });
    return route.fulfill({
      status: 403,
      json: { error: 'hidden fixture value' },
    });
  });
  s.open = async () => {
    const p = await ctx.newPage();
    p.setDefaultTimeout(8500);
    p.on('pageerror', (e) => errors.push(e.name));
    p.on('console', (m) => {
      if (
        m.type() === 'error' &&
        !m.text().startsWith('Failed to load resource')
      )
        errors.push(m.text().slice(0, 60));
    });
    p.on('dialog', (d) => d.accept());
    s.load = async (page) => {
      await page.goto(origin + '/' + duty);
      await page.addStyleTag({
        content: bundle.outputFiles.find((f) => f.path.endsWith('.css')).text,
      });
    };
    await s.load(p);
    return p;
  };
  return s;
}

test('focus revalidates a withdrawn duty promptly and coalesces a burst', async (t) => {
  const s = await fixture(t),
    p = await s.open();
  await p.locator('article').waitFor();
  await p.locator('textarea').fill('private draft');
  const start = s.calls.length;
  s.duty = null;
  await focus(p);
  await p.getByRole('alert').waitFor({ timeout: 2000 });
  assert.equal(await p.locator('article,textarea,.staff-role').count(), 0);
  assert.equal(s.calls.slice(start).filter((x) => x === 'modules').length, 1);
  assert.doesNotMatch(
    await p.locator('main').innerText(),
    /hidden fixture|Demo Studio|private draft/,
  );
});

test('unverifiable success never clears the receipt or reports an approval', async (t) => {
  const s = await fixture(t),
    p = await s.open();
  s.handle = async (r, c) => {
    if (c.op === 'approve') {
      await r.fulfill({
        json: { state: 'approved', revision: 3, org: uid(2) },
      });
      return true;
    }
    if (c.op === 'receipt') {
      await r.fulfill({ json: { recorded: true, operation: 'resolve' } });
      return true;
    }
    return false;
  };
  await btn(p, '已核实并批准').click();
  await btn(p, '只读核对结果').waitFor({ timeout: 1800 });
  assert.doesNotMatch(await p.locator('main').innerText(), /已保存|已批准/);
  await btn(p, '只读核对结果').click();
  await p.waitForFunction(
    () => !document.querySelector('#staff-work button:disabled'),
  );
  assert.equal(await btn(p, '只读核对结果').count(), 1);
  assert.equal(s.calls.filter((x) => x === 'approve').length, 1);
});

test('two tabs refresh from the server after one confirmed action; repeated click makes one write', async (t) => {
  const s = await fixture(t),
    a = await s.open(),
    b = await s.open();
  await Promise.all([a, b].map((p) => p.locator('article').waitFor()));
  const gate = Promise.withResolvers(),
    arrived = Promise.withResolvers();
  s.handle = async (r, c) => {
    if (c.op !== 'approve') return false;
    arrived.resolve();
    await gate.promise;
    s.queue = [];
    await r.fulfill({
      json: { org: c.org, state: 'approved', revision: c.revision + 1 },
    });
    return true;
  };
  try {
    await btn(a, '已核实并批准').evaluate((el) => {
      el.click();
      el.click();
    });
    await arrived.promise;
    assert.ok(await btn(a, '已核实并批准').isDisabled());
    assert.equal(await b.locator('article').count(), 1);
  } finally {
    gate.resolve();
  }
  await b.getByText('暂无待审申请。').waitFor({ timeout: 1900 });
  assert.equal(s.calls.filter((c) => c === 'approve').length, 1);
  await a.getByText('企业认证已通过。').waitFor();
  await a.waitForTimeout(450);
  assert.equal(s.calls.filter((c) => c === 'reviewQueue').length, 4);
  await s.load(a);
  await a.getByText('暂无待审申请。').waitFor();
  assert.equal(s.calls.filter((c) => c === 'approve').length, 1);
});

test('failed write, reload and read-only receipt recovery never replay a command', async (t) => {
  const s = await fixture(t, 'operations'),
    p = await s.open();
  s.handle = async (r, c) => {
    if (c.op === 'resolve') {
      s.cases = [ticket(1, 'review')];
      await r.abort('connectionfailed');
      return true;
    }
    if (c.op === 'receipt') {
      await r.fulfill({ json: { recorded: true, operation: 'resolve' } });
      return true;
    }
    return false;
  };
  await btn(p, '开始人工处理').click();
  await btn(p, '只读核对结果').waitFor();
  assert.doesNotMatch(await p.locator('main').innerText(), /已保存|已更新/);
  await s.load(p);
  await btn(p, '只读核对结果').press('Enter');
  await btn(p, '结束工单').waitFor();
  assert.equal(s.calls.filter((c) => c === 'resolve').length, 1);
  assert.equal(s.calls.filter((c) => c === 'receipt').length, 1);
});

test('a late response cannot revive a stale case; denial from a queue clears staff content', async (t) => {
  const s = await fixture(t, 'operations'),
    p = await s.open();
  await p.getByText('Case 1', { exact: true }).waitFor();
  const gate = Promise.withResolvers(),
    arrival = Promise.withResolvers();
  let old = true;
  s.handle = async (r, c) => {
    if (c.op !== 'desk' || !old) return false;
    old = false;
    arrival.resolve();
    await gate.promise;
    await r.fulfill({ json: desk([ticket(888)]) });
    return true;
  };
  await focus(p);
  try {
    await arrival.promise;
    s.cases = [ticket(2)];
    await focus(p);
    await p.getByText('Case 2', { exact: true }).waitFor({ timeout: 1800 });
  } finally {
    gate.resolve();
  }
  await p.waitForTimeout(250);
  assert.equal(await p.getByText('Case 888', { exact: true }).count(), 0);
  assert.equal(await p.getByText('Case 2', { exact: true }).count(), 1);
  s.handle = async (r, c) => {
    if (c.op !== 'desk') return false;
    await r.fulfill({ status: 403, json: { message: 'test confidential' } });
    return true;
  };
  await focus(p);
  await p.getByRole('alert').waitFor({ timeout: 1800 });
  assert.equal(await p.locator('#staff-work,.staff-role,article').count(), 0);
  assert.doesNotMatch(await p.locator('main').innerText(), /test confidential/);
});

test('slow modules time out safely; recovery never revives expired credentials', async (t) => {
  const s = await fixture(t),
    p = await s.open();
  await p.locator('article').waitFor();
  const gate = Promise.withResolvers();
  s.handle = async (r, c) => {
    if (c.op !== 'modules') return false;
    await gate.promise;
    await r.fulfill({ json: { stages: [9], duty: 'review' } });
    return true;
  };
  await focus(p);
  try {
    await p.getByText(/暂时无法确认权限/).waitFor({ timeout: 4300 });
    assert.equal(await p.locator('article').count(), 0);
  } finally {
    gate.resolve();
  }
  s.handle = async (r, c) => {
    if (c.op !== 'modules') return false;
    await r.fulfill({ status: 401, json: { message: 'do not display' } });
    return true;
  };
  await btn(p, '重新检查').press('Enter');
  await p.locator('a[href="/login"]').waitFor();
  assert.doesNotMatch(
    await p.locator('main').innerText(),
    /do not display|Demo Studio/,
  );
  assert.equal(s.calls.filter((x) => x === 'modules').length, 3);
});

test('account session change suspends a second tab even without a focus event', async (t) => {
  const s = await fixture(t),
    p = await s.open(),
    other = await s.open();
  await p.locator('article').waitFor();
  await other.locator('article').waitFor();
  s.duty = null;
  await other.evaluate(() => {
    const bus = new BroadcastChannel('ecv-workspace-session');
    bus.postMessage({ type: 'changed', source: 'test-tab' });
    bus.close();
  });
  await p.getByRole('alert').waitFor({ timeout: 1800 });
  assert.equal(await p.locator('article').count(), 0);
});

async function checkLayout(p, tag) {
  for (const width of [375, 390, 768, 1280, 1440]) {
    await p.setViewportSize({ width, height: 860 });
    await p.evaluate(() => document.fonts.ready);
    assert.equal(
      await p.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
      tag + ' ' + width,
    );
    if (width <= 390) {
      const top = await p
        .locator('article:visible')
        .first()
        .evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
      assert.ok(top < 800, tag + ' first item starts at ' + top);
    }
    const targets = p.locator(
      'main a:visible,main input:visible,main select:visible,main textarea:visible,main summary:visible,main button:visible',
    );
    for (const node of await targets.all()) {
      await node.scrollIntoViewIfNeeded();
      const check = await node.evaluate((el) => {
        const b = el.getBoundingClientRect();
        return (
          b.height >= 44 &&
          b.left >= 0 &&
          b.right <= innerWidth &&
          el.contains(
            document.elementFromPoint(
              b.left + b.width / 2,
              b.top + b.height / 2,
            ),
          ) &&
          (el.tagName !== 'BUTTON' || el.scrollWidth <= el.clientWidth + 1)
        );
      });
      assert.ok(
        check,
        tag +
          ' ' +
          width +
          ' ' +
          (await node.evaluate(
            (el) => el.tagName + ' ' + el.innerText.slice(0, 25),
          )),
      );
    }
    await p.evaluate(() => window.scrollTo(0, 0));
    if ([390, 768, 1440].includes(width))
      await p.screenshot({
        path: out + '/' + tag + '-' + width + '.png',
        fullPage: true,
      });
  }
}

test('review searches the pending batch only, preserving unsent reasons and language choice', async (t) => {
  const s = await fixture(t);
  s.queue = [
    company(),
    { ...company(2), name: '云杉设计 ' + 'Orchid'.repeat(12) },
  ];
  const p = await s.open();
  const search = p.getByRole('searchbox');
  await search.waitFor();
  await checkLayout(p, 'queue-zh');
  await p.locator('textarea').first().fill('Keep this revision');
  const reads = s.calls.length;
  await search.fill('ｏＲＣＨｉＤ');
  assert.equal(await p.locator('article:visible').count(), 1);
  await search.fill('杭州');
  assert.equal(await p.locator('article:visible').count(), 0);
  await p.getByText(/当前列表没有匹配项/).waitFor();
  await btn(p, 'English').press('Enter');
  assert.equal(await search.inputValue(), '杭州');
  await btn(p, 'Clear filters').press('Enter');
  assert.equal(
    await p.locator('textarea').first().inputValue(),
    'Keep this revision',
  );
  assert.equal(s.calls.length, reads);
  await checkLayout(p, 'queue-en');
});

test('desk filters visible references and statuses locally and resets filters on real page navigation', async (t) => {
  const s = await fixture(t, 'operations');
  const first = {
    ...ticket(2, 'closed'),
    id: 'deed0002-0000-4000-a000-000000000002',
  };
  const pages = [];
  s.handle = async (r, c) => {
    if (c.op !== 'desk') return false;
    pages.push(c.page);
    await r.fulfill({
      json: c.page ? desk([ticket(3)]) : desk([ticket(1), first], true),
    });
    return true;
  };
  const p = await s.open(),
    search = p.getByRole('searchbox');
  await search.waitFor();
  await checkLayout(p, 'desk-zh');
  await p.getByLabel('工单状态').selectOption('closed');
  await search.fill('DEED');
  assert.equal(await p.locator('article:visible').count(), 1);
  await p.getByText('Case 2', { exact: true }).waitFor();
  assert.equal(await p.locator('article:visible textarea').count(), 0);
  await search.fill('00000002');
  await p.getByText(/当前列表没有匹配项/).waitFor();
  assert.deepEqual(pages, [0]);
  await btn(p, '下一页').press('Enter');
  await p.getByText('Case 3', { exact: true }).waitFor();
  await btn(p, '上一页').click();
  await search.waitFor();
  assert.equal(await search.inputValue(), '');
  assert.equal(await p.getByLabel('工单状态').inputValue(), '');
  assert.deepEqual(pages, [0, 1, 0]);
  await btn(p, 'English').click();
  await checkLayout(p, 'desk-en');
});

test('version conflict is explained, stale draft cleared, and only a new human decision may retry', async (t) => {
  const s = await fixture(t);
  s.handle = async (r, c) => {
    if (c.op !== 'reject') return false;
    s.queue = [{ ...company(), revision: 4 }];
    await r.fulfill({ status: 409, json: { message: 'never expose this' } });
    return true;
  };
  const p = await s.open();
  await p.locator('textarea').fill('Earlier reason');
  await btn(p, '驳回').click();
  await p.getByText(/状态或版本已变更/).waitFor();
  await p.getByText(/Demo Studio 1 · v4/).waitFor();
  assert.equal(await p.locator('textarea').inputValue(), '');
  assert.ok(await btn(p, '驳回').isDisabled());
  assert.doesNotMatch(
    await p.locator('main').innerText(),
    /never expose this|已驳回/,
  );
  assert.equal(s.calls.filter((x) => x === 'reject').length, 1);
});
