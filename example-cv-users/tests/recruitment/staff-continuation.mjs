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
