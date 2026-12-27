// V75 enterprise entry, actual isolated sessions. Deliberately drop one response
// after the signed Worker has finished. Never route a request to the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import { setup, origin } from './worker.mjs';
import {
  out,
  button,
  press,
  section,
  fit,
  confirm,
} from './p51-cloud-harness.mjs';

test(
  'integrated enterprise route, single committed job, lost reply, matching and bookmark recovery',
  { timeout: 135000 },
  async (t) => {
    const f = await setup(t);
    await f.open();
    const reviewer = await f.account('reviewer');
    await f.sql(
      `INSERT INTO cv_recruit.staff VALUES('${reviewer.id}','review',now()+interval '1 hour')`,
    );
    const { org } = await f.change('founder', 'createOrg', {
      name: 'Pine Studio',
    });
    await f.change('founder', 'submitOrg', { org, revision: 1 });
    await f.change('reviewer', 'approve', { org, revision: 2, human: true });
    const spec = {
      roles: [],
      cities: [],
      skills: ['react'],
      years: null,
      type: [],
    };
    await f.change('candidate', 'saveDraft', {
      revision: 0,
      spec,
      details: { summary: 'Do not disclose this' },
    });
    await f.change('candidate', 'publishCard', {
      revision: 1,
      preview: spec,
      show: ['skills'],
      search: true,
      contact: true,
      agree: true,
      consentVersion: 2,
    });
    const browser = await chromium.launch({
    ...(process.env.RECRUITMENT_BROWSER === 'chrome' ? { channel: 'chrome' } : {}),
      args: [
        '--host-resolver-rules=MAP * ~NOTFOUND',
        '--no-proxy-server',
        '--disable-background-networking',
      ],
    });
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 850 },
      serviceWorkers: 'block',
    });
    const p = await ctx.newPage();
    p.setDefaultTimeout(14000);
    const errors = [],
      calls = [];
    t.after(async () => {
      await browser.close();
      assert.deepEqual(errors, []);
    });
    let drop = true;
    p.on('pageerror', (e) => errors.push(e.name));
    await ctx.route('**/*', async (r) => {
      const req = r.request(),
        url = new URL(req.url());
      if (url.origin !== origin) {
        errors.push('unexpected origin');
        return r.abort();
      }
      const headers = await req.allHeaders();
      delete headers['accept-encoding'];
      const res = await f.mf.dispatchFetch(req.url(), {
        method: req.method(),
        headers,
        redirect: 'manual',
        ...(req.postDataBuffer() ? { body: req.postDataBuffer() } : {}),
      });
      const body = Buffer.from(await res.arrayBuffer());
      if (url.pathname === '/api/recruitment') {
        const op = req.postDataJSON().op;
        calls.push(op);
        assert.match(res.headers.get('cache-control'), /no-store/);
        if (op === 'saveJob' && drop) {
          drop = false;
          assert.equal(res.status, 200);
          return r.abort('connectionfailed');
        }
      }
      const reply = Object.fromEntries(res.headers);
      for (const k of ['content-encoding', 'content-length', 'set-cookie'])
        delete reply[k];
      const list = res.headers.getSetCookie();
      if (list.length) reply['set-cookie'] = list.join('\n');
      return r.fulfill({ status: res.status, headers: reply, body });
    });
    const credentials = f.credentials('founder');
    await p.goto(origin + '/login');
    await p.fill('[name=email]', credentials.email);
    await p.fill('[name=password]', credentials.password);
    await p.press('[name=password]', 'Enter');
    await p.waitForURL('**/dashboard');
    await p.locator('a[href="/dashboard/recruitment"]').click();
    await p.waitForURL('**/dashboard/recruitment');
    await p
      .locator('.workspace-switch a[href="/dashboard/enterprise"]')
      .click();
    await p.waitForURL('**/dashboard/enterprise');
    await p.getByText(/尚无核准额度/).waitFor();
    assert.equal(await p.locator('.staff-work,.job-home').count(), 0);
    await p.locator('[data-shortcut=newJob]').press('Enter');
    await p.waitForSelector('[name=title]:focus');
    await p.fill('[name=title]', 'Product engineer');
    await p.fill('textarea', 'React or SQL');
    await press(p, '本地解析');
    await p.screenshot({ path: out + '/quick-edit.png' });
    confirm(p, false);
    await section(p, 'team');
    assert.equal(await p.inputValue('[name=title]'), 'Product engineer');
    await p
      .getByRole('button', { name: '保存岗位', exact: true })
      .evaluate((el) => {
        el.click();
        el.click();
      });
    await button(p, '核对回执').waitFor();
    assert.equal(await p.locator('[role=alert]:visible').count(), 1);
    assert.doesNotMatch(await p.locator('main').innerText(), /请刷新核对/);
    await p.screenshot({ path: out + '/unknown-outcome.png' });
    await press(p, '核对回执');
    await p.getByText(/已找到原操作记录/).waitFor();
    assert.equal(await p.locator('[name=title]').count(), 0);
    assert.equal(calls.filter((op) => op === 'saveJob').length, 1);
    assert.equal((await f.post('founder', { op: 'jobs', org })).length, 1);
    await section(p, 'jobs');
    await p.locator('[data-job]').click();
    await p.getByText('技能满足任一项', { exact: true }).waitFor();
    await p.locator('[data-jump=results]').press('Enter');
    await p.waitForSelector('[data-results-start]:focus');
    await press(p, '单独复核');
    await p.getByText('逐项依据', { exact: true }).waitFor();
    assert.doesNotMatch(
      await p.locator('main').innerText(),
      /Do not disclose this/,
    );
    await press(p, '收藏');
    await button(p, '取消收藏').waitFor();
    confirm(p, false);
    await press(p, '发起站内意向');
    assert.equal(calls.filter((op) => op === 'propose').length, 0);
    confirm(p);
    await press(p, '发起站内意向');
    await press(p, '查看联系结果');
    await p
      .getByText(/待回应/)
      .first()
      .waitFor();
    confirm(p);
    await press(p, '撤回');
    await p.locator('article').filter({ hasText: '已取消' }).waitFor();
    await section(p, 'jobs');
    await p.locator('[data-job]').click();
    await press(p, '编辑条件');
    await p.fill('[name=title]', 'Product engineer II');
    await press(p, '保存岗位');
    await p
      .locator('[data-job]')
      .filter({ hasText: 'Product engineer II' })
      .waitFor();
    await press(p, 'English');
    await fit(p, 'compiled shell', 320);
    await p.screenshot({ path: out + '/compiled-en.png', fullPage: true });
    await p.reload();
    await p.getByText('Organization workspace', { exact: true }).waitFor();
    await p.locator('a[href="/dashboard?personal=1"]').press('Enter');
    await p.waitForURL('**/dashboard?personal=1');
    await p.goto(origin + '/account');
    await press(p, 'Sign out');
    await p.waitForURL('**/login');
  },
);
