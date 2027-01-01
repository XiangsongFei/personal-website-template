import { attachStaffTransport } from './staff-transport.mjs';
const { chromium } = await import(process.env.S5_PLAYWRIGHT_MODULE ?? '../../.runtime/s8-tools/node_modules/playwright/index.mjs');
import { setup, origin } from './worker.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

const output = process.env.NIGHT_SHOTS ?? '.runtime/recruitment';
mkdirSync(output, { recursive: true });
const press = (p, name) => p.getByRole('button', { name, exact: true }).click();

async function enterEnterprise(p) {
  assert.equal(await p.locator('a[href^="/dashboard/enterprise"]').count(),0);
  await p.goto(origin+'/dashboard/enterprise');
  await p.waitForURL(origin + '/dashboard/enterprise');
  await p.locator('.enterprise-shell h1').waitFor();
  assert.equal(await p.locator('.job-home,[data-staff-panel],.staff-work').count(), 0);
}
async function pendingCompany(p) {
  await p.locator('.enterprise-summary').getByText('审核中',{exact:true}).waitFor();
  assert.equal(await p.locator('[data-organization-revision]').innerText(),'v2');
}
const section = (p,id) => p.locator('[data-section="'+id+'"]').click();

export async function browse(t, observe, memberRead) {
  const f = await setup(t, undefined, undefined, memberRead);
  await f.open();
  const browser = await chromium.launch({
    ...(process.env.RECRUITMENT_BROWSER === 'chrome'
      ? { channel: 'chrome' }
      : {}),
    args: [
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--no-proxy-server',
      '--disable-background-networking',
    ],
  });
  const errors = [];
  let drop = false;
  let lostOperation = 'report';
  const redirects = new WeakMap();
  t.after(async () => {
    await browser.close();
    assert.deepEqual(errors, []);
  });
  const account = async (
    tag,
    width = 390,
    registered = false,
    hasProfile = false,
    staffDuty = null,
    stayOnHome = false,
  ) => {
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
    if (staffDuty) await attachStaffTransport(page, origin, f.mf, errors);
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
      if (
        drop &&
        url.pathname === '/api/recruitment' &&
        req.postDataJSON()?.op === lostOperation
      ) {
        drop = false;
        assert.equal(response.status, 200);
        await response.arrayBuffer();
        return route.abort('connectionfailed');
      }
      const out = Object.fromEntries(response.headers);
      delete out['set-cookie'];
      delete out['content-encoding'];
      delete out['content-length'];
      // Playwright splits a multi-line set-cookie value into response
      // headers for Chromium. The browser enforces Path, lifetime and flags.
      const lines = response.headers.getSetCookie();
      if (lines.length) out['set-cookie'] = lines.join('\n');
      if (observe && url.pathname === '/api/recruitment' && method === 'POST')
        await observe(req.postDataJSON().op, response.status);
      const body = Buffer.from(await response.arrayBuffer());
      await route.fulfill({ status: response.status, headers: out, body });
    });
    await f.login(tag, !registered);
    const creds = f.credentials(tag);
    await page.goto(origin + '/login');
    await page.fill('[name=email]', creds.email);
    await page.fill('[name=password]', creds.password);
    await page.press('[name=password]', 'Enter');
    const destination = staffDuty ? '/dashboard/management' : '/dashboard';
    await page.waitForURL(origin + destination);
    assert.equal(new URL(page.url()).pathname, destination);
    const jar = (await ctx.cookies(origin)).filter((c) =>
      c.name.startsWith('__Host-ecv-users-session'),
    );
    assert.ok(jar.length > 0);
    for (const cookie of jar) {
      assert.ok(cookie.httpOnly && cookie.secure);
      assert.equal(cookie.path, '/');
      assert.equal(cookie.sameSite, 'Lax');
      assert.ok(cookie.expires > Date.now() / 1000);
    }
    if (staffDuty) {
      assert.ok(['review','operations'].includes(staffDuty));
      await page.locator('.staff-work').waitFor();
      assert.equal(await page.locator('.staff-role').innerText(),
        staffDuty === 'review' ? '独立审核员' : '运营人员');
      assert.equal(await page.locator('[data-choice], [data-staff-panel], input[name=org]').count(),0);
      return page;
    }
    if (stayOnHome) return page;
    await page.locator('a[href="/dashboard/recruitment"]').click();
    if (hasProfile) {
      await page
        .getByRole('heading', { name: '已授权', exact: true })
        .waitFor();
      const summary = page
        .locator('details.career-group > summary')
        .filter({ hasText: /私人求职草稿/ });
      await summary.press('Enter');
    }
    await page.locator('input[data-choice=skills-react]').waitFor();
    return page;
  };
  return {
    f,
    browser,
    account,
    redirects,
    loseReceipt: (op = 'report') => {
      lostOperation = op;
      drop = true;
    },
  };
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
    assert.equal(await a.locator('details.career-group[open]').count(), 0);
    await a.locator('details.career-group > summary').first().press('Enter');
    assert.equal(await a.isChecked('[name=agree]'), false);
    await a.locator('details.career-group > summary').first().press('Enter');
    await layout(a, 'consent');
    await press(a, 'English');
    await a.getByRole('heading', { name: 'Active', exact: true }).waitFor();
    await layout(a, 'consent-en');
    await press(a, '中文');
    const b = await account('app-b', 1440);
    await enterEnterprise(b);
    await press(b, '创建企业');
    await b.fill('input[name=org]', 'Orchid');
    await press(b, '保存草稿');
    await press(b, '提交认证');
    await pendingCompany(b);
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
    await section(b,'people');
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
    const tab = await a.context().newPage();
    tab.setDefaultTimeout(14500);
    await tab.goto(origin + '/dashboard/recruitment');
    const badge = tab.locator('[data-unread="1"]');
    await badge.waitFor();
    await a.uncheck('[name=badge]');
    await a.locator('[name=badge]:not(:checked)').waitFor();
    await badge.waitFor({ state: 'detached' });
    await tab.reload();
    await tab
      .locator('[data-choice=skills-sql]')
      .waitFor({ state: 'attached' });
    assert.equal(await badge.count(), 0);
    await a.check('[name=badge]');
    await badge.waitFor();
    await press(a, '全部标为已读');
    await badge.waitFor({ state: 'detached' });
    await tab.close();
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
      assert.equal(
        (await p.context().cookies(origin)).filter((c) =>
          c.name.startsWith('__Host-ecv-users-session'),
        ).length,
        0,
      );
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
test(
  'organization and JD survive transient network loss, then one human-approved task produces one response',
  { timeout: 140000 },
  async (t) => {
    const { f, account } = await browse(t);
    const recipient = await account('talent', 360);
    await recipient.check('[data-choice=skills-react]');
    await recipient.click('[data-action=save]');
    await recipient.check('[data-show=skills]');
    await recipient.check('[name=search]');
    await recipient.selectOption('[name=contact]', 'on');
    await recipient.check('[name=agree]');
    await recipient.click('[data-action=approve]');
    await recipient
      .getByRole('heading', { name: '已授权', exact: true })
      .waitFor();
    const p = await account('agent', 1280);
    await enterEnterprise(p);
    await press(p, '创建企业');
    await p.fill('input[name=org]', 'Aster');
    const interrupt = async (selector, text) => {
      await p.evaluate(() => window.dispatchEvent(new Event('offline')));
      // Control only browser visibility and connection events. There is no external fallback.
      await p.evaluate(() => {
        Object.defineProperty(document, 'hidden', {
          configurable: true,
          value: true,
        });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await p
        .getByText(/网络或服务异常/)
        .first()
        .waitFor();
      assert.equal(await p.locator(selector).isVisible(), false);
      assert.equal(await p.inputValue(selector), text);
      await p.evaluate(() => {
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('online'));
      });
      await p.locator(selector).waitFor();
      assert.equal(await p.inputValue(selector), text);
    };
    await interrupt('input[name=org]', 'Aster');
    await press(p, '保存草稿');
    await press(p, '提交认证');
    await pendingCompany(p);
    const reviewer = await f.account('verify');
    await f.sql(
      `INSERT INTO cv_recruit.staff VALUES('${reviewer.id}','review',now()+interval '1 hour')`,
    );
    const pending = (await f.post('verify', { op: 'reviewQueue' }))[0];
    await f.change('verify', 'approve', {
      org: pending.org,
      revision: pending.revision,
      human: true,
    });
    await f.sql(
      `INSERT INTO cv_recruit.limits VALUES('team:${pending.org}',3,1,now()+interval '1 hour',1)`,
    );
    await section(p,'jobs');
    await press(p, '新建岗位');
    await p.fill('[name=title]', 'Orchid');
    await p.fill('.career-panel textarea', 'React 或 SQL');
    await press(p, '本地解析');
    await interrupt('[name=title]', 'Orchid');
    await press(p, '保存岗位');
    await p.fill('[name=task-name]', 'Custom task');
    await p.fill('.career-panel textarea', 'Draft JD');
    await interrupt('.career-panel textarea', 'Draft JD');
    await press(p, '创建任务草稿');
    p.once('dialog', (d) => d.accept());
    await press(p, '确认启动');
    await p.getByRole('button', { name: '暂停任务', exact: true }).waitFor();
    await press(p, '单独复核');
    p.once('dialog', (d) => d.accept());
    await p.getByText('邀请措辞草稿', { exact: true }).click();
    await p.fill('[name=local-note]', 'Reference only');
    await press(p, '确认复核并申请执行票');
    const execute = p.getByRole('button', {
      name: '最终人工确认',
      exact: true,
    });
    await execute.waitFor();
    assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.intents'), '0');
    await p.screenshot({ path: output + '/approval.png', fullPage: true });
    p.once('dialog', (d) => d.accept());
    await execute.click();
    await p.getByText(/已发起意向 · 1/).waitFor();
    assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.intents'), '1');
    assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.usage'), '2');
    await press(recipient, '站内意向');
    recipient.once('dialog', (d) => d.accept());
    await press(recipient, '接受');
    await p.getByText('任务报告与操作记录', { exact: true }).click();
    await p.getByText('已接受 · 1', { exact: true }).waitFor();
    assert.equal(
      await f.sql(
        "SELECT count(*) FROM cv_recruit.receipts WHERE result::text LIKE '%Reference only%'",
      ),
      '0',
    );
    await press(p, '联系记录');
    await p.getByText(/已接受/).waitFor();
    for (const tab of [p, recipient]) {
      await tab.goto(origin + '/account');
      await press(tab, '退出登录');
      await tab.waitForURL('**/login');
    }
  },
);

test(
  'a committed request whose reply was lost survives reload without executing the action again',
  { timeout: 70000 },
  async (t) => {
    const { f, account, loseReceipt } = await browse(t);
    const p = await account('reporter', 390);
    await press(p, '帮助与反馈');
    loseReceipt();
    await press(p, '提交问题类别');
    const reconcile = p.getByRole('button', { name: '只读核对结果' });
    await reconcile.waitFor();
    assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.reports'), '1');
    await p.reload();
    await reconcile.click();
    await p.getByText(/已找到原操作记录/).waitFor();
    assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.reports'), '1');
    assert.equal(
      await f.sql(
        "SELECT count(*) FROM cv_recruit.receipts WHERE action='report'",
      ),
      '1',
    );
    await p.goto(origin + '/account');
    await press(p, '退出登录');
    await p.waitForURL('**/login');
  },
);

test(
  'owner chooses a private reference, switches named to anonymous and sees unchanged website scope',
  { timeout: 120000 },
  async (t) => {
    const { f, account } = await browse(t);
    const { emptyTextContent, textCommand } =
      await import('../../lib/editor/resume-text.ts');
    const { envelope } = await import('./native.mjs');
    const person = await f.account('signed-profile');
    const text = emptyTextContent('profile');
    text.translations.zh.name = '秋岚';
    const input = textCommand({
      siteId: person.site,
      section: 'profile',
      content: text,
      expectedRevision: 0,
      requestId: crypto.randomUUID(),
    });
    const saved = await f.wire(
      '/rpc/ecv_account_text_v1',
      'POST',
      await envelope(f, person, 'save_resume_text', {
        input,
        canonical: JSON.stringify(input),
      }),
      person.token,
    );
    assert.equal(saved.status, 200);
    const p = await account('signed-profile', 360, true);
    await p.getByText('选择私人简历中的内容', { exact: true }).click();
    await p.selectOption('[name=source]', 'profile');
    await p.click('[data-copy]');
    await p.getByText('署名与职业概况', { exact: true }).click();
    assert.equal(await p.inputValue('[name=candidate-name]'), '秋岚');
    await p.fill('[name=candidate-summary]', 'Research and engineering');
    await p.fill('[name=candidate-education]', 'Private marker');
    await p.check('[data-choice=skills-react]');
    await p.getByText('行业、语言及工作偏好', { exact: true }).click();
    await p.check('[data-preference=languages-en]');
    await p.check('[data-preference=availability-now]');
    await p.click('[data-action=save]');
    await p.check('[data-show=skills]');
    await p.check('[data-show=summary]');
    await p.getByText(/文字或网站可能显示身份/).waitFor();
    assert.equal(await p.isDisabled('[data-action=approve]'), true);
    await p.check('[data-show=name]');
    await p.check('[data-show=languages]');
    await p.check('[name=search]');
    await p.selectOption('[name=contact]', 'off');
    await p.check('[name=agree]');
    await p.click('[data-action=approve]');
    await p.getByText('已授权', { exact: true }).waitFor();
    const current = p.locator('.careers .s8-overview');
    assert.match(await current.innerText(), /秋岚/);
    assert.doesNotMatch(await current.innerText(), /Private marker/);
    await p.screenshot({ path: output + '/named.png', fullPage: true });
    await p.getByText('重新选择展示范围', { exact: true }).click();
    for (const key of ['name', 'summary', 'education', 'skills'])
      assert.equal(await p.isChecked('[data-show=' + key + ']'), false);
    await p.check('[data-show=skills]');
    await p.check('[name=search]');
    await p.selectOption('[name=contact]', 'off');
    await p.check('[name=agree]');
    await p.click('[data-action=approve]');
    await current.getByText(/企业看到的资料 · v3/).waitFor();
    assert.doesNotMatch(
      await current.innerText(),
      /秋岚|Research and engineering/,
    );
    await p.getByText('最近授权记录', { exact: true }).click();
    await current
      .getByText(/授权版本 2/)
      .first()
      .waitFor();
    await p.screenshot({ path: output + '/anonymous.png', fullPage: true });
    assert.equal(
      await f.sql('SELECT count(*) FROM cv_product_private.revisions'),
      '1',
    );
    await p.goto(origin + '/account');
    await press(p, '退出登录');
    await p.waitForURL('**/login');
  },
);

test(
  'membership opt-in, reviewed company, member acceptance, no access across roles and immediate exit',
  { timeout: 160000 },
  async (t) => {
    const { f, account } = await browse(t);
    const o = await account('member-owner', 1280);
    const c = await account('member-colleague', 390);
    await enterEnterprise(o);
    await press(o, '创建企业');
    await o.fill('input[name=org]', 'Greenway');
    await o.getByText('企业资料与招聘职责', { exact: true }).click();
    await o.fill('[name=company-zh]', '绿野');
    await o.fill('[name=company-en]', 'Greenway');
    await o.fill('[name=company-city]', '上海');
    await o.fill('[name=company-about]', 'Research');
    await o.fill('[name=company-responsibility]', 'Hiring lead');
    await press(o, '保存草稿');
    await press(o, '提交认证');
    await pendingCompany(o);
    const reviewer = await f.account('approver');
    await f.sql(
      `INSERT INTO cv_recruit.staff VALUES('${reviewer.id}','review',now()+interval '30 minutes')`,
    );
    const p = await account('approver', 768, true, false, 'review');
    await p.getByRole('heading', {name:'独立审核队列',exact:true}).waitFor();
    assert.equal(await p.locator('[data-ticket]').count(), 0);
    await p.getByText('企业资料与招聘职责', { exact: true }).click();
    await p.getByText(/Hiring lead/).waitFor();
    p.once('dialog', (d) => d.accept());
    await press(p, '已核实并批准');
    await o.getByText('已认证',{exact:true}).waitFor();
    await section(o,'team');
    await press(o, '成员与申请');
    await enterEnterprise(c);
    await press(c,'加入企业');
    await press(c, '生成邀请编号');
    const code = await c.locator('[data-invite-ref]').innerText();
    await o.fill('[name=invite-reference]', code);
    await o.selectOption('[name=invite-role]', 'hr');
    o.once('dialog', (d) => d.accept());
    await press(o, '发起成员邀请');
    await c.locator('[data-invite]').waitFor();
    await c.screenshot({ path: output + '/invitation.png', fullPage: true });
    c.once('dialog', (d) => d.accept());
    await press(c, '接受邀请');
    const next = c
      .locator('[data-team] option')
      .filter({ hasText: /Greenway/ });
    await next.waitFor({ state: 'attached' });
    await c.selectOption('[data-team]', await next.getAttribute('value'));
    assert.equal(
      await c.getByRole('button', { name: '成员与申请', exact: true }).count(),
      0,
    );
    assert.equal(await c.getByText(/Hiring lead/).count(), 0);
    await c.getByRole('button', { name: '岗位', exact: true }).waitFor();
    await section(c,'team');
    assert.equal(await c.locator('[data-section=members]').count(),0);
    assert.equal(await c.getByRole('button',{name:'成员与申请',exact:true}).count(),0);
    c.once('dialog', (d) => d.accept());
    await press(c, '退出企业');
    await c.getByText(/当前企业访问已失效/).waitFor();
    assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.members'), '0');
    assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.intents'), '0');
    for (const tab of [p, c, o]) {
      await tab.goto(origin + '/account');
      await press(tab, '退出登录');
      await tab.waitForURL('**/login');
    }
  },
);

test(
  'real filtered pagination, range errors, keyboard removal and current grant on mobile',
  { timeout: 180000 },
  async (t) => {
    const { f, account } = await browse(t);
    const reviewer = await f.account('auth-review');
    await f.sql(
      `INSERT INTO cv_recruit.staff VALUES('${reviewer.id}','review',now()+interval '30 minutes')`,
    );
    const { org } = await f.change('employer', 'createOrg', {
      name: 'Search team',
    });
    await f.change('employer', 'submitOrg', { org, revision: 1 });
    await f.change('auth-review', 'approve', { org, revision: 2, human: true });
    for (let i = 0; i < 12; i++) {
      const spec = {
        roles: ['analyst'],
        skills: ['sql'],
        type: ['internship'],
        cities: ['shanghai'],
        years: i,
      };
      const tag = 'talent-' + i;
      await f.change(tag, 'saveDraft', { revision: 0, spec });
      await f.change(tag, 'publishCard', {
        revision: 1,
        consentVersion: 1,
        preview: spec,
        show: Object.keys(spec),
        agree: true,
        contact: false,
        search: true,
      });
    }
    const p = await account('employer', 390, true);
    await enterEnterprise(p);
    await p.selectOption('[data-team]', org);
    await section(p,'people');
    const rows = p.locator('[data-person]');
    await rows.nth(9).waitFor();
    const ids = () =>
      rows.evaluateAll((list) => list.map((x) => x.dataset.person));
    const initial = await ids();
    assert.equal(initial.length, 10);
    await press(p, '下一页');
    await rows.nth(1).waitFor();
    const other = await ids();
    assert.equal(other.length, 2);
    assert.equal(new Set([...initial, ...other]).size, 12);
    await press(p, '上一页');
    await rows.nth(9).waitFor();
    assert.deepEqual(await ids(), initial);
    await p.screenshot({ path: output + '/return-to-results.png' });
    assert.ok(
      await rows.first().evaluate((el) => {
        const r = el.getBoundingClientRect();
        return (
          r.top >=
            Math.max(0,document.querySelector('.enterprise-top').getBoundingClientRect().bottom) && r.top < innerHeight
        );
      }),
      'returning to page one must reveal the first card',
    );
    assert.equal(
      await p
        .locator('[data-results-start]')
        .evaluate((el) => document.activeElement === el),
      true,
    );
    await p.fill('[name=keyword]', 'ＳＱＬ');
    await p.getByText('高级筛选', { exact: true }).click();
    await p.fill('[name=min]', '8');
    await p.fill('[name=max]', '2');
    await p.getByText(/最低年限不能大于/).waitFor();
    assert.ok(await p.getByRole('button', { name: '应用筛选' }).isDisabled());
    assert.equal(await rows.count(), 0);
    await p.fill('[name=max]', '10');
    await press(p, '应用筛选');
    await rows.nth(2).waitFor();
    assert.equal(await rows.count(), 3);
    await p.getByRole('button', { name: '单独复核' }).first().click();
    await press(p, '返回列表');
    await rows.nth(2).waitFor();
    assert.equal(await p.inputValue('[name=min]'), '8');
    await f.change('talent-10', 'withdraw', { revision: 2, agree: true });
    await rows.nth(2).waitFor({ state: 'detached' });
    assert.equal(await rows.count(), 2);
    const chip = p.getByRole('button', { name: /≥ 8/ });
    await chip.focus();
    await p.keyboard.press('Enter');
    assert.equal(await p.inputValue('[name=min]'), '');
    await press(p, '应用筛选');
    await rows.nth(9).waitFor();
    await p.screenshot({ path: output + '/search-mobile.png', fullPage: true });
    await press(p, '清空筛选');
    assert.equal(await p.inputValue('[name=keyword]'), '');
    await press(p, 'English');
    await p.getByRole('button', { name: 'Clear filters' }).waitFor();
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await p.goto(origin + '/account');
    await p.getByRole('button', { name: /sign out|log out/i }).click();
    await p.waitForURL('**/login');
  },
);
test(
  'operator acts on a linked report only; restoring recruitment does not revive contact',
  { timeout: 140000 },
  async (t) => {
    const { f, account } = await browse(t);
    const r = await f.account('ops-reviewer'),
      s = await f.account('ops');
    await f.sql(
      `INSERT INTO cv_recruit.staff VALUES('${r.id}','review',now()+interval '30 minutes'),('${s.id}','operations',now()+interval '30 minutes')`,
    );
    const { org } = await f.change('ops-owner', 'createOrg', {
      name: 'Workroom',
    });
    await f.change('ops-owner', 'submitOrg', { org, revision: 1 });
    await f.change('ops-reviewer', 'approve', {
      org,
      revision: 2,
      human: true,
    });
    const spec = {
      roles: ['analyst'],
      skills: [],
      cities: [],
      type: [],
      years: null,
    };
    await f.change('case-author', 'saveDraft', { revision: 0, spec });
    await f.change('case-author', 'publishCard', {
      revision: 1,
      preview: spec,
      show: ['roles'],
      agree: true,
      contact: true,
      search: true,
      consentVersion: 1,
    });
    const {
      items: [card],
    } = await f.post('ops-owner', { op: 'browse', org, page: 0 });
    await f.change('ops-owner', 'propose', {
      org,
      id: card.id,
      revision: card.revision,
      human: true,
    });
    const user = await account('case-author', 390, true, true);
    await press(user, '站内意向');
    user.once('dialog', (d) => d.accept());
    await press(user, '举报此意向');
    const dutyButtons = (page) =>
      page.locator('[data-staff-panel]');
    assert.equal(await dutyButtons(user).count(), 0);
    const reviewer = await account('ops-reviewer', 390, true, false, 'review');
    const p = await account('ops', 768, true, false, 'operations');
    for (const [actor, label, personalTab] of [
      [reviewer, '企业认证审核', '本人对照'],
      [p, '运营工单处理', '帮助与反馈'],
    ]) {
      await actor.getByRole('heading', {name: label, exact:true}).waitFor();
      await actor.locator('a[href="/dashboard?personal=1"]').click();
      await actor.waitForURL(origin + '/dashboard?personal=1');
      await actor.waitForLoadState('networkidle');
      assert.equal(await actor.locator('a[href="/dashboard/management"]').count(),1);
      await actor.locator('a[href="/dashboard/recruitment"]').click();
      await actor.locator('[data-staff-panel]').waitFor();
      assert.equal(await dutyButtons(actor).count(),1);
      assert.equal(await actor.locator('a[href="/dashboard/enterprise"]').count(), 0);
      await press(actor, personalTab);
      await actor.getByRole('button',{ name: personalTab, exact:true, pressed:true }).waitFor();
      assert.equal(await actor.locator('[data-ticket], .staff-work').count(),0);
      assert.doesNotMatch(await actor.locator('.careers').innerText(),/独立审核队列|运营处理/);
      assert.equal(await dutyButtons(actor).count(),1);
      await dutyButtons(actor).click();
      await actor.waitForURL(origin+'/dashboard/management');
      await actor.getByRole('heading',{name:label,exact:true}).waitFor();
      assert.equal(await actor.locator('.staff-work').count(),1);
    }
    assert.equal(await reviewer.locator('[data-ticket]').count(),0);
    await p.locator('[data-ticket]').waitFor();
    p.once('dialog', (d) => d.accept());
    await press(p, '开始人工处理');
    await p
      .locator('[data-ticket]')
      .getByText(/人工处理中/)
      .waitFor();
    const hold = p.getByRole('button', { name: '暂停发件人招聘' });
    await hold.waitFor();
    assert.ok(await hold.isDisabled());
    await p.selectOption('[name=review-reason]', 'safety');
    p.once('dialog', (d) => d.accept());
    await hold.click();
    await p
      .getByText(/限制发件人招聘/)
      .first()
      .waitFor();
    await f.post('ops-owner', { op: 'browse', org, page: 0 }, 403);
    await f.post('ops', { op: 'browse', org, page: 0 }, 403);
    await p.screenshot({ path: output + '/ops.png', fullPage: true });
    await p.selectOption('[name=review-reason]', 'verification');
    p.once('dialog', (d) => d.accept());
    await press(p, '解除招聘限制');
    await p
      .getByText(/已解除限制/)
      .first()
      .waitFor();
    assert.equal(
      (await f.post('ops-owner', { op: 'browse', org, page: 0 })).items.length,
      1,
    );
    await user.getByText(/Workroom · 已取消/).waitFor();
    assert.equal(
      await f.sql(
        'SELECT count(*) FROM cv_product_private.accounts WHERE security_hold',
      ),
      '0',
    );
    for (const tab of [p, user, reviewer]) {
      await tab.goto(origin + '/account');
      await press(tab, '退出登录');
      await tab.waitForURL('**/login');
    }
  },
);
async function workspace(t, observe) {
  const { f, account, loseReceipt } = await browse(t, observe);
  const reviewer = await f.account('approver');
  await f.sql(
    `INSERT INTO cv_recruit.staff VALUES('${reviewer.id}','review',now()+interval '30 minutes')`,
  );
  const { org } = await f.change('editor', 'createOrg', { name: 'Workspace' });
  await f.change('editor', 'submitOrg', { org, revision: 1 });
  await f.change('approver', 'approve', { org, revision: 2, human: true });
  await f.sql(
    `INSERT INTO cv_recruit.limits VALUES('team:${org}',5,1,now()+interval '1 hour',1)`,
  );
  const spec = {
    roles: ['analyst'],
    skills: ['sql'],
    cities: [],
    type: [],
    years: null,
  };
  const { id: job } = await f.change('editor', 'saveJob', {
    org,
    title: 'New role',
    spec,
    revision: 0,
  });
  const p = await account('editor', 1280, true);
  const open = async (page) => {
    await enterEnterprise(page);
    await page.selectOption('[data-team]', org);
    await section(page,'jobs');
    await page.locator('[data-job="' + job + '"]').click();
    await page.locator('input[name=task-name]').waitFor();
  };
  await open(p);
  return { p, f, job, open, org, dropTask: () => loseReceipt('newTask') };
}
test(
  'a delayed new-task readback cannot present a second create action',
  { timeout: 100000 },
  async (t) => {
    const hold = Promise.withResolvers(),
      started = Promise.withResolvers();
    let created = false;
    const { p, f } = await workspace(t, async (op, status) => {
      if (op === 'newTask' && status === 200) created = true;
      if (created && op === 'tasks' && status === 200) {
        started.resolve();
        await hold.promise;
      }
    });
    await p.fill('[name=task-name]', 'Single charge');
    await press(p, '创建任务草稿');
    try {
      await started.promise;
      assert.equal(
        await p
          .getByRole('button', { name: '创建任务草稿', exact: true })
          .count(),
        0,
      );
      assert.equal(
        await p
          .getByRole('button', { name: '新任务', exact: true })
          .isEnabled(),
        false,
      );
    } finally {
      hold.resolve();
    }
    await p.getByRole('button', { name: '确认启动', exact: true }).waitFor();
    assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.tasks'), '1');
    assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.usage'), '1');
    await p.goto(origin + '/account');
    await press(p, '退出登录');
    await p.waitForURL('**/login');
  },
);
test(
  'another tab updates a job without discarding local JD edits or changing the favorites filter',
  { timeout: 100000 },
  async (t) => {
    const { p, job, open } = await workspace(t);
    await p.fill('.career-panel textarea', 'Unsaved local copy');
    const other = await p.context().newPage();
    other.setDefaultTimeout(16000);
    await other.goto(origin + '/dashboard/recruitment');
    await open(other);
    await press(other, '编辑条件');
    await other.fill('[name=title]', 'Changed in second tab');
    await press(other, '保存岗位');
    await other
      .locator('[data-job="' + job + '"]')
      .filter({ hasText: 'v2' })
      .waitFor();
    await p
      .locator('[data-job="' + job + '"]')
      .filter({ hasText: 'v2' })
      .waitFor();
    assert.equal(
      await p.inputValue('.career-panel textarea'),
      'Unsaved local copy',
    );
    assert.ok(
      await p.getByRole('button', { name: '创建任务草稿' }).isDisabled(),
    );
    await press(other, '全部可见人才');
    const saved = other.getByLabel('仅收藏');
    await saved.check();
    await other.getByText('高级筛选', { exact: true }).click();
    await other.selectOption('[name=sort]', 'oldest');
    await press(other, '应用筛选');
    assert.ok(await saved.isChecked());
    await other.close();
    p.once('dialog', (d) => d.accept());
    await p.goto(origin + '/account');
    await press(p, '退出登录');
    await p.waitForURL('**/login');
  },
);

test(
  'navigation reloads permissions without a parallel badge request',
  { timeout: 45000 },
  async (t) => {
    const operations = [];
    const { account } = await browse(t, (op, status) =>
      operations.push({ op, status }),
    );
    const page = await account('nav-badge', 390);
    await page.waitForFunction(
      () => document.querySelector('[data-choice=skills-react]') !== null,
    );
    await page.waitForTimeout(5400);
    assert.ok(
      operations.filter((x) => x.op === 'modules' && x.status === 200).length >=
        2,
    );
    assert.equal(operations.filter((x) => x.op === 'badge').length, 0);
    await page.goto(origin + '/account');
    await press(page, '退出登录');
    await page.waitForURL('**/login');
  },
);

test(
  'admin demotion clears another recruiter’s JD and releases creation controls on both tabs',
  { timeout: 90000 },
  async (t) => {
    const { f, account } = await browse(t);
    const reviewer = await f.account('approver');
    await f.sql(
      `INSERT INTO cv_recruit.staff VALUES('${reviewer.id}','review',now()+interval '1 hour')`,
    );
    const { org } = await f.change('owner', 'createOrg', {
      name: 'Permissions',
    });
    await f.change('owner', 'submitOrg', { org, revision: 1 });
    await f.change('approver', 'approve', { org, revision: 2, human: true });
    const { application } = await f.change('admin', 'apply', { org });
    await f.change('owner', 'admit', {
      org,
      revision: 3,
      human: true,
      id: application,
      access: 'admin',
    });
    const {
      members: [granted],
    } = await f.post('owner', { op: 'members', org });
    await f.sql(
      `INSERT INTO cv_recruit.limits VALUES('team:${org}',5,1,now()+interval '1 hour',1)`,
    );
    const { id: job } = await f.change('owner', 'saveJob', {
      org,
      title: 'Shared role',
      spec: {
        roles: ['analyst'],
        skills: ['sql'],
        cities: [],
        type: [],
        years: null,
      },
      revision: 0,
    });
    const { task } = await f.change('owner', 'newTask', {
      org,
      job,
      jobRevision: 1,
      title: 'Restricted draft',
      jd: 'Prior manager only',
    });
    const page = await account('admin', 768, true);
    const tab = await page.context().newPage();
    await tab.goto(origin + '/dashboard/recruitment');
    for (const p of [page, tab]) {
      p.setDefaultTimeout(14000);
      await enterEnterprise(p);
      await p.selectOption('[data-team]', org);
      await section(p,'jobs');
      await p.locator('[data-job="' + job + '"]').click();
      await p.getByRole('button', { name: /Restricted draft/ }).click();
      const editor = p.locator('.career-panel textarea');
      await p.waitForFunction(
        () =>
          document.querySelector('.career-panel textarea')?.value ===
          'Prior manager only',
      );
      await editor.fill('Local delegated edits');
    }
    await f.change('owner', 'changeRole', {
      org,
      revision: 4,
      id: granted.id,
      human: true,
      access: 'hr',
    });
    await f.post('admin', { op: 'taskDetail', org, task, revision: 1 }, 403);
    for (const p of [page, tab]) {
      await p
        .getByRole('button', { name: /Restricted draft/ })
        .waitFor({ state: 'detached' });
      assert.equal(
        await p.evaluate(() =>
          Array.from(document.querySelectorAll('textarea')).some((el) =>
            /Prior manager only|Local delegated edits/.test(el.value),
          ),
        ),
        false,
      );
      await p.getByText(/权限已变化/).waitFor();
      await section(p,'jobs');
      await p.locator('[data-job="'+job+'"]').click();
      await p.getByRole('button',{name:'新任务',exact:true}).waitFor();
      assert.ok(
        await p
          .getByRole('button', { name: '新任务', exact: true })
          .isEnabled(),
      );
      assert.equal(await p.getByText(/正在核对刚才的任务/).count(), 0);
      await p.getByText(/已清空旧任务详情/).waitFor();
      assert.equal(await p.getByRole('button', {name:/Restricted draft/}).count(),0);
      assert.ok(await p.getByRole('button',{name:'创建任务草稿',exact:true}).isDisabled());
    }
    await tab.close();
    await page.goto(origin + '/account');
    await press(page, '退出登录');
    await page.waitForURL('**/login');
  },
);

for (const [width, height] of [
  [320, 650],
  [390, 800],
  [768, 880],
  [1024, 800],
  [1440, 920],
]) {
  test(
    'keyboard reachability and header clearance at ' + width,
    { timeout: 140000 },
    async (t) => {
      const { account } = await browse(t);
      const p = await account('keyboard', width);
      await p.setViewportSize({ width, height });
      const traces = [];
      for (const locale of ['zh', 'en']) {
        if (locale === 'en') await press(p, 'English');
        await p.evaluate(() => {
          document.activeElement?.blur();
          window.scrollTo(0, 0);
        });
        await p.evaluate(() => document.fonts.ready);
        await p.waitForFunction(() => window.scrollY === 0);
        await p.locator('.dashboard-skip').focus();
        await p.keyboard.press('Enter');
        await p.waitForFunction(
          () => document.activeElement?.id === 'dashboard-main',
        );
        await p.keyboard.press('Tab');
        await p.waitForFunction(
          () => document.activeElement?.getAttribute('href') === '/dashboard',
        );
        const anchor = p.locator('.careers header a[href="/dashboard"]');
        await anchor.focus();
        for (const direction of ['Tab', 'Shift+Tab']) {
          for (let i = 0; i < 170; i++) {
            await p.keyboard.press(direction);
            const m = await p.evaluate(
              () =>
                new Promise((r) =>
                  requestAnimationFrame(() => {
                    const el = document.activeElement,
                      b = el?.getBoundingClientRect(),
                      hit =
                        b &&
                        document.elementFromPoint(
                          b.left + b.width / 2,
                          b.top + b.height / 2,
                        );
                    const active = !!el?.closest('.careers');
                    r({
                      active,
                      top: Math.round(b?.top ?? 0),
                      ok: !active || el === hit || el.contains(hit),
                      name:
                        el?.tagName +
                        ' ' +
                        (el?.getAttribute('name') ?? el?.innerText ?? '').slice(
                          0,
                          24,
                        ),
                      overlap: hit?.closest('.dashboard-header')
                        ? 'header'
                        : hit?.tagName,
                      scroll: window.scrollY,
                    });
                  }),
                ),
            );
            if (!m.active) break;
            traces.push({ direction, locale, ...m });
          }
          if (direction === 'Tab') await p.keyboard.press('Shift+Tab');
        }
        await p.evaluate(() => {
          window.scrollTo(0, 0);
          document.activeElement?.blur();
        });
        await p.waitForFunction(() => window.scrollY === 0);
        await p.screenshot({
          path: output + '/top-' + locale + '-' + width + '.png',
        });
      }
      const failures = traces.filter((x) => !x.ok);
      writeFileSync(
        output + '/keys-' + width + '.json',
        JSON.stringify(traces),
      );
      await p.goto(origin + '/account');
      await press(p, 'Sign out');
      await p.waitForURL('**/login');
      assert.ok(traces.length >= 40);
      for (const lang of ['zh', 'en'])
        for (const direction of ['Tab', 'Shift+Tab'])
          assert.ok(
            traces.filter((x) => x.locale === lang && x.direction === direction)
              .length >= 10,
            lang + ' ' + direction,
          );
      assert.deepEqual(failures, []);
    },
  );
}

test(
  'idle dashboard stops polling, hides private results and revalidates on resume',
  { timeout: 190000 },
  async (t) => {
    const { account } = await browse(t);
    const p = await account('idle');
    await p.check('input[data-choice=skills-react]');
    const reload = p.getByRole('button', { name: '重新核对权限' });
    await reload.waitFor({ timeout: 145000 });
    assert.equal(await p.locator('input[data-choice=skills-react]').count(), 0);
    let reads = 0;
    p.on('request', (req) => {
      if (req.url() === origin + '/api/recruitment') reads++;
    });
    await p.waitForTimeout(9500);
    assert.equal(reads, 0);
    await reload.click();
    await p.locator('input[data-choice=skills-react]').waitFor();
    assert.ok(reads >= 2);
    assert.equal(await p.isChecked('input[data-choice=skills-react]'), true);
    await p.goto(origin + '/account');
    await press(p, '退出登录');
    await p.waitForURL('**/login');
  },
);

test('cloud review: reselecting new job after confirming discard starts empty', async (t) => {
  const { p } = await workspace(t);
  await press(p, '新建岗位');
  await p.fill('input[name=title]', 'Old draft');
  await p.fill('.career-panel textarea', 'React 或 SQL');
  p.once('dialog', (d) => d.accept());
  await press(p, '新建岗位');
  assert.equal(await p.inputValue('input[name=title]'), '');
  assert.equal(await p.inputValue('.career-panel textarea'), '');
  await p.fill('input[name=title]', 'New draft');
  for (const [text, mode] of [
    ['React且SQL', 'all'],
    [' React  OR\nSQL ', 'any'],
  ]) {
    await p.fill('.career-panel textarea', text);
    await press(p, '本地解析');
    assert.equal(await p.getByLabel('技能条件').inputValue(), mode);
  }
  await p.fill('.career-panel textarea', 'React 且 SQL 或 Java');
  await press(p, '本地解析');
  assert.ok(await p.getByRole('button', { name: '保存岗位' }).isDisabled());
  p.once('dialog', (d) => d.accept());
  await press(p, '全部可见人才');
  await p.goto(origin + '/account');
  await press(p, '退出登录');
  await p.waitForURL('**/login');
});
test('cloud review: reconciled task creation requires a fresh choice', async (t) => {
  const { p, f, dropTask } = await workspace(t);
  await p.fill('[name=task-name]', 'Lost receipt');
  dropTask();
  await press(p, '创建任务草稿');
  await press(p, '核对回执');
  await p.getByText(/已找到原操作记录/).waitFor();
  assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.tasks'), '1');
  assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.usage'), '1');
  assert.equal(
    await p.getByRole('button', { name: '创建任务草稿' }).isEnabled(),
    false,
  );
  await p.getByRole('button', { name: /Lost receipt ·/ }).waitFor();
  p.once('dialog', (d) => d.accept());
  await press(p, '新任务');
  assert.equal(await p.inputValue('[name=task-name]'), 'New role');
  await p.goto(origin + '/account');
  await press(p, '退出登录');
  await p.waitForURL('**/login');
});

test(
  'cloud review: saved changes, independent contact revocation and matching operator references',
  { timeout: 130000 },
  async (t) => {
    const { account, f } = await browse(t);
    const reviewer = await f.account('review');
    await f.sql(
      `INSERT INTO cv_recruit.staff VALUES('${reviewer.id}','review',now()+interval '1 hour')`,
    );
    const { org } = await f.change('org-owner', 'createOrg', {
      name: 'North Labs',
    });
    await f.change('org-owner', 'submitOrg', { org, revision: 1 });
    await f.change('review', 'approve', { org, revision: 2, human: true });
    const a = await account('person', 390);
    await a.check('[data-choice=skills-react]');
    await a.click('[data-action=save]');
    await a.check('[data-show=skills]');
    await a.check('[name=search]');
    await a.selectOption('[name=contact]', 'on');
    await a.check('[name=agree]');
    await a.click('[data-action=approve]');
    await a.getByRole('heading', { name: '已授权', exact: true }).waitFor();
    const o = await account('org-owner', 1280, true);
    await enterEnterprise(o);
    await o.selectOption('[data-team]', org);
    await section(o,'people');
    await press(o, '单独复核');
    o.once('dialog', (d) => d.accept());
    await press(o, '发起站内意向');
    const code = await o.locator('[data-contact-ref]').innerText();
    assert.match(code, /^[a-f0-9]{8}$/);
    await press(o, '联系记录');
    assert.equal(await o.locator('[data-sent-ref]').innerText(), code);
    await press(a, '站内意向');
    await a.getByText(code, { exact: true }).waitFor();
    a.once('dialog', (d) => d.accept());
    await press(a, '拒收此企业');
    await a.getByRole('button', { name: /解除拒收.*North Labs/ }).click();
    await press(a, '求职资料');
    await a
      .locator('details.career-group > summary')
      .filter({ hasText: /私人求职草稿/ })
      .click();
    await a.check('[data-choice=skills-sql]');
    await a.click('[data-action=save]');
    await a.getByText(/私人草稿已改变/).waitFor();
    await press(a, '撤回联系许可');
    await a
      .getByText('不可邀请', {exact:true})
      .first()
      .waitFor();
    await a.reload();
    await a.getByText(/私人草稿已改变/).waitFor();
    assert.doesNotMatch(await a.locator('.s8-overview').innerText(), /SQL/);
    await press(a, 'English');
    await a.getByText(/Your draft has changed/).waitFor();
    await a.screenshot({
      path: output + '/withheld-skills.png',
      fullPage: true,
    });
    await press(a, '中文');
    await press(a, '暂停展示');
    await a.getByRole('heading', { name: '已暂停', exact: true }).waitFor();
    await a.check('[data-show=skills]');
    await a.check('[name=search]');
    assert.notEqual(await a.inputValue('[name=contact]'), 'on');
    await a.selectOption('[name=contact]', 'off');
    await a.check('[name=agree]');
    await a.click('[data-action=approve]');
    await a.getByRole('heading', { name: '已授权', exact: true }).waitFor();
    assert.match(await a.locator('.s8-overview').innerText(), /SQL/);
    for (const p of [a, o]) {
      await p.goto(origin + '/account');
      await press(p, '退出登录');
      await p.waitForURL('**/login');
    }
  },
);

test('cloud review: membership reference survives a new page and shows only my member identifier', async (t) => {
  const { f, account } = await browse(t);
  const r = await f.account('review');
  await f.sql(
    `INSERT INTO cv_recruit.staff VALUES('${r.id}','review',now()+interval '1 hour')`,
  );
  const { org } = await f.change('owner', 'createOrg', {
    name: 'Blue Limited',
  });
  await f.change('owner', 'submitOrg', { org, revision: 1 });
  await f.change('review', 'approve', { org, revision: 2, human: true });
  const c = await account('member', 320);
  await enterEnterprise(c);
    await press(c,'加入企业');
  await c.getByLabel('企业编号', { exact: true }).fill(org);
  await press(c, '申请加入');
  const ref = await c.locator('[data-application]').innerText();
  await c.reload();
  await c.waitForURL(origin+'/dashboard/enterprise');
  await press(c,'加入企业');
  assert.equal(await c.locator('[data-application]').innerText(), ref);
  await f.change('owner', 'admit', {
    org,
    id: ref,
    human: true,
    revision: 3,
    access: 'viewer',
  });
  await c.locator('[data-application]').waitFor({ state: 'detached' });
  await c.selectOption('[data-team]', org);
  const id = (await f.post('owner', { op: 'members', org })).members[0].id;
  await c.getByText('成员编号',{exact:true}).click();
  await c.getByText(id, { exact: true }).waitFor();
  assert.equal(
    await c.getByRole('button', { name: '成员与申请', exact: true }).count(),
    0,
  );
  assert.ok(
    await c.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  await c.screenshot({ path: output + '/member-320.png' });
  await c.goto(origin + '/account');
  await press(c, '退出登录');
  await c.waitForURL('**/login');
});

test('cloud review: missing capacity explains the next step without a transaction', async (t) => {
  const { p, f } = await workspace(t);
  await f.sql(
    "UPDATE cv_recruit.limits SET expires=clock_timestamp()-interval '1 second'",
  );
  await p.getByText(/额度已到期/).waitFor();
  assert.equal(await p.getByRole('button',{name:'创建任务草稿'}).count(),0);
  await p.getByText('查看和停止已有任务',{exact:true}).waitFor();
  await press(p, 'English');
  await p.getByText(/allocation expired/).waitFor();
  assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.usage'), '0');
  assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.tasks'), '0');
  await p.screenshot({ path: output + '/capacity-en.png' });
  await p.goto(origin + '/account');
  await press(p, 'Sign out');
  await p.waitForURL('**/login');
});
test('cloud review: explicit signed logout removes stale controls and offers sign in', async (t) => {
  const { account } = await browse(t);
  const a = await account('inactive', 360);
  const b = await a.context().newPage();
  await b.goto(origin + '/account');
  await press(b, '退出登录');
  await b.waitForURL('**/login');
  await a.getByRole('link', { name: '重新登录', exact: true }).waitFor();
  assert.equal(await a.locator('[data-action=save]').count(), 0);
  assert.equal(
    await a
      .getByRole('link', { name: '重新登录', exact: true })
      .getAttribute('href'),
    '/login',
  );
  await a.screenshot({ path: output + '/session-expired.png' });
  await b.close();
});

test('cloud review: pending creation recovery does not disable a different job', async (t) => {
  const { p, f, org, dropTask } = await workspace(t);
  const { id } = await f.change('editor', 'saveJob', {
    org,
    title: 'Other role',
    revision: 0,
    spec: {
      roles: ['analyst'],
      skills: ['sql'],
      type: [],
      years: null,
      cities: [],
    },
  });
  await p.fill('[name=task-name]', 'Receipt pending');
  dropTask();
  await press(p, '创建任务草稿');
  await press(p, '核对回执');
  await p.getByText(/已找到原操作记录/).waitFor();
  p.once('dialog', (d) => d.accept());
  await p.locator('[data-job="' + id + '"]').click();
  await p.locator('input[name=task-name]').waitFor();
  assert.equal(await p.inputValue('input[name=task-name]'), 'Other role');
  assert.ok(await p.getByRole('button', { name: '创建任务草稿' }).isEnabled());
  assert.equal(await p.getByText(/已核对创建回执/).count(), 0);
  await p.goto(origin + '/account');
  await press(p, '退出登录');
  await p.waitForURL('**/login');
});
test('cloud review: concurrent organization insertion does not detach the picker from its current panel', async (t) => {
  const { f, account } = await browse(t);
  const p = await account('multi', 390);
  const owner = await f.account('multi-owner'),
    member = await f.login('multi', false);
  async function insert(a, b) {
    await f.sql(`WITH companies AS (INSERT INTO cv_recruit.orgs(owner_id,label,state,expires)
  SELECT '${owner.id}', 'Team '||lpad(i::text,2,'0'),'approved',now()+interval '1 hour' FROM generate_series(${a},${b})i RETURNING id)
  INSERT INTO cv_recruit.members(org,account,access) SELECT id,'${member.id}','hr' FROM companies`);
  }
  await insert(1, 12);
  await enterEnterprise(p);
  const picker = p.locator('[data-team]');
  const id = await picker
    .locator('option')
    .filter({ hasText: 'Team 12' })
    .getAttribute('value');
  await picker.selectOption(id);
  await section(p,'jobs');
  await insert(0, 0);
  await p.getByRole('button', { name: '下一组' }).waitFor();
  assert.equal(await picker.getAttribute('data-current-org'), id);
  assert.equal(await picker.locator('option[value="'+id+'"]').count(),1);
  await p.getByRole('heading', { name: 'Team 12' }).waitFor();
  await p.screenshot({ path: output + '/concurrent-membership.png' });
  await p.goto(origin + '/account');
  await press(p, '退出登录');
  await p.waitForURL('**/login');
});

test('P37 persistent navigation, guarded exit and independent dashboard destination',{timeout:105000}, async t=>{
 const {account}=await browse(t);
 const page=await account('navigation',1280);
 const nav='a[href="/dashboard/recruitment#dashboard-main"]';
 const link=page.locator('.dashboard-sidebar '+nav);
 assert.equal(await link.getAttribute('aria-current'),'page');
 await page.check('[data-choice=skills-react]');
 let prompts=0;
 page.once('dialog',async dialog=>{prompts++;await dialog.dismiss()});
 await page.locator('.dashboard-sidebar .dashboard-nav-item[href="/dashboard"]').click();
 assert.equal(prompts,1);
 assert.ok(await page.isChecked('[data-choice=skills-react]'));
 await press(page,'放弃修改');
 await page.locator('.careers header a[href="/dashboard"]').click();
 await page.waitForURL('**/dashboard');
 const card=page.locator('.dashboard-destinations a[href="/dashboard/recruitment"]');
 await card.waitFor();
 for (const width of [320,360,390,430,768,820,1024,1280,1440,1920]){
   await page.setViewportSize({width,height:900});
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),String(width));
   if(width>800)assert.ok(await link.isVisible());
   else{
     const menu=page.locator('.dashboard-menu-toggle');await menu.click();
     await page.locator('.dashboard-mobile-navigation '+nav).waitFor();
     if(width===390)await page.screenshot({path:output+'/mobile-menu.png'});
     await page.keyboard.press('Escape');
   }
   if(width===390||width===1280)await page.screenshot({path:output+'/dashboard-'+width+'.png'});
 }
 await press(page,'English');
 assert.equal(await link.innerText(),'Job search');
 await page.locator('.dashboard-sidebar a[href="/dashboard/website"]').click();
 await page.waitForURL('**/dashboard/website');
 await link.waitFor();
 await page.setViewportSize({width:390,height:790});
 await page.locator('.dashboard-menu-toggle').click();
 await page.locator('.dashboard-mobile-navigation '+nav).press('Enter');
 await page.getByRole('heading',{name:'Job search',exact:true}).waitFor();
 await page.goto(origin+'/account');await press(page,'Sign out');await page.waitForURL('**/login');
});

test('P37 inbox distinguishes preferences from active consent and respects closed stages',{timeout:100000},async t=>{
 const ops=[];
 const {account,f}=await browse(t,(op,status)=>ops.push([op,status]));
 await f.account('choices');
 const a=await account('choices',390,true);
 await press(a,'站内意向');
 const summary=a.locator('#career-contact-status');
 await a.getByText(/目前没有可检索的授权资料/).waitFor();
 assert.ok(await a.isChecked('[name=accepting]'));
 assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.cards'),'0');
 await a.screenshot({path:output+'/preference-only.png'});
 await press(a,'查看求职授权');
 await a.check('[data-choice=skills-react]');await a.click('[data-action=save]');
 await a.check('[data-show=skills]');await a.check('[name=search]');await a.selectOption('[name=contact]','on');await a.check('[name=agree]');await a.click('[data-action=approve]');
 await a.getByRole('heading',{name:'已授权',exact:true}).waitFor();
 await press(a,'站内意向');await a.getByText(/已允许符合条件的企业/).waitFor();
 a.once('dialog',d=>d.accept());await a.uncheck('[name=accepting]');
 await a.getByText(/已停止接收/).waitFor();
 await a.check('[name=accepting]');await a.getByText(/已允许符合条件的企业/).waitFor();
 await f.change('choices','revokeContact',{revision:2});
 await a.getByText(/当前展示版本未允许联系/).waitFor();
 await press(a,'English');
 assert.match(await summary.innerText(),/does not allow contact/);
 await f.sql('UPDATE cv_recruit.rollout SET enabled=false,everyone=false WHERE stage=8');
 await a.getByText(/Profiles are unavailable/).waitFor();
 const start=ops.length;await a.waitForTimeout(5200);
 assert.equal(ops.slice(start).filter(([op])=>op==='self').length,0);
 assert.equal(await a.getByRole('button',{name:'Check profile consent'}).count(),0);
 await a.goto(origin+'/account');await press(a,'Sign out');await a.waitForURL('**/login');
});

test('P37 company guidance keeps the application optional, review independent and retry explicit', {timeout:75000},async t=>{
 const {f,account}=await browse(t);
 const p=await account('guide-owner',390);
 await enterEnterprise(p);
    await press(p, '创建企业');
 const guide=p.locator('[data-application-guide]');
 await guide.locator('summary').press('Enter');
 assert.equal(await guide.locator('ol li').count(),3);
 await p.fill('[name=org]','Linden Studio');
 await press(p,'English');
 assert.equal(await p.inputValue('[name=org]'),'Linden Studio');
 await guide.getByText('Before submitting',{exact:true}).waitFor();
 await p.screenshot({path:output+'/application-en.png',fullPage:true});
 await press(p,'中文');await press(p,'保存草稿');
 await p.getByText(/核对企业资料后，提交认证/).waitFor();
 await press(p,'提交认证');
 await p.getByText(/等待审核结果，无需重复提交/).waitFor();
 assert.equal(await p.getByRole('button',{name:'岗位',exact:true}).count(),0);
 await p.screenshot({path:output+'/application-waiting.png'});
 const reviewer=await f.account('guide-review');
 await f.sql(`INSERT INTO cv_recruit.staff VALUES('${reviewer.id}','review',now()+interval '30 minutes')`);
 const [item]=await f.post('guide-review',{op:'reviewQueue'});
 await f.change('guide-review','reject',{org:item.org,revision:item.revision,human:true,reason:'Complete the name'});
 await p.getByText(/Complete the name/).waitFor();
 await p.getByText(/按退回原因修改资料/).waitFor();
 await press(p,'修改资料');
 await p.getByLabel('企业名称',{exact:true}).fill('Linden Studio Labs');
 await press(p,'保存修改');
 await p.getByText(/核对企业资料后，提交认证/).waitFor();
 await press(p,'提交认证');await p.getByText(/等待审核结果，无需重复提交/).waitFor();
 assert.equal((await f.post('guide-review',{op:'reviewQueue'}))[0].name,'Linden Studio Labs');
 await p.goto(origin+'/account');await press(p,'退出登录');await p.waitForURL('**/login');
});

test('P37 assistant prerequisites and a safe return from empty self comparison',{timeout:75000},async t=>{
 const {account,f}=await browse(t);
 const p=await account('comparison',390);
 await press(p,'本人对照');
 await p.check('[data-choice=skills-react]');await press(p,'开始对照');
 const guide=p.locator('[data-compare-empty]');
 await guide.waitFor();
 await p.screenshot({path:output+'/comparison.png',fullPage:true});
 await guide.getByRole('button',{name:'前往求职资料'}).press('Enter');
 await p.getByRole('heading',{name:'未加入',exact:true}).waitFor();
 await enterEnterprise(p);
 const help=p.locator('[data-assistant-requirements]');
 await help.locator('summary').press('Enter');
 await help.getByText(/认证通过不会自动获得额度/).waitFor();
 await press(p,'English');
 await help.getByText(/Viewers cannot run tasks/).waitFor();
 assert.equal(await help.locator('button,input,a').count(),0);
 assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.cards'),'0');
 await p.goto(origin+'/account');await press(p,'Sign out');await p.waitForURL('**/login');
});

test('P37 career sections preserve a private draft and never infer consent',{timeout:95000},async t=>{
 const {account,f}=await browse(t);
 const p=await account('segments',320);
 const progress=p.locator('.career-completion');
 const jump=async key=>{
   await p.locator('[aria-controls="career-'+key+'"]').press('Enter');
   const target=p.locator('#career-'+key);
   assert.ok(await target.evaluate(el=>{
      const top=el.getBoundingClientRect().top;
      return el.contains(document.activeElement)&&top>=document.querySelector('.dashboard-header').getBoundingClientRect().bottom&&top<innerHeight;
   }),key);
 };
 assert.equal(await progress.getAttribute('value'),'0');
 for(const k of ['source','summary','roles','cities','type','preferences','skills'])await jump(k);
 await p.check('[data-choice=skills-react]');
 assert.equal(await progress.getAttribute('value'),'1');
 for(const lang of ['zh','en']){
   if(lang==='en')await press(p,'English');
   for(const width of [320,360,390,430,768,820,1024,1280,1440,1920]){
     await p.setViewportSize({width,height:820});
     assert.ok(await p.evaluate(()=>innerWidth>=document.documentElement.scrollWidth),lang+width);
     if(width===390||width===820){
       await p.locator('#career-start').evaluate(el=>el.scrollIntoView());
       await p.screenshot({path:output+'/groups-'+lang+width+'.png'});
     }
   }
 }
 await p.setViewportSize({width:390,height:790});
 await jump('save'); await press(p,'Back to sections');
 await jump('skills');assert.ok(await p.isChecked('[data-choice=skills-react]'));
 await jump('save');await p.click('[data-action=save]');
 await p.waitForSelector('#career-consent > summary:focus');
 assert.ok(await p.isDisabled('[data-action=approve]'));
 assert.equal(await p.locator('#career-consent input:checked').count(),0);
 await p.reload();await jump('skills');
 assert.ok(await p.isChecked('[data-choice=skills-react]'));
 await jump('consent');assert.equal(await p.inputValue('[name=contact]'),'');
 assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.cards'),'0');
 await p.goto(origin+'/account');await press(p,'Sign out');await p.waitForURL('**/login');
});

test('P37 a failed consent refresh removes stale contact eligibility before recovery', { timeout: 95000 }, async t => {
  const { account, f } = await browse(t);
  await f.account('signal');
  const p = await account('signal', 390, true);
  await p.check('[data-choice=skills-react]');
  await p.click('[data-action=save]');
  await p.check('[data-show=skills]');
  await p.check('[name=search]');
  await p.selectOption('[name=contact]', 'on');
  await p.check('[name=agree]');
  await p.click('[data-action=approve]');
  await p.getByRole('heading', { name: '已授权', exact: true }).waitFor();
  await press(p, '站内意向');
  const status = p.locator('#career-contact-status');
  await p.getByText(/已允许符合条件的企业/).waitFor();
  let interrupted = 0;
  await p.route('**/api/recruitment', async route => {
    const req = route.request();
    if (req.method() === 'POST' && req.postDataJSON().op === 'self' && !interrupted) {
      interrupted++;
      return route.abort('connectionfailed');
    }
    return route.fallback();
  });
  await p.getByText(/无法核实当前授权/).waitFor();
  assert.equal(interrupted, 1);
  assert.doesNotMatch(await status.innerText(), /已允许/);
  await f.change('signal', 'pause', { revision: 2 });
  await p.getByText(/目前没有可检索的授权资料/).waitFor({timeout: 22000});
  assert.ok(await p.isChecked('[name=accepting]'));
  await p.goto(origin + '/account');
  await press(p, '退出登录');
  await p.waitForURL('**/login');
});

test('P45 real management route: history, duty change, offline removal, keyboard and explicit personal return',
  { timeout: 135000 }, async t => {
    const { f, account } = await browse(t);
    const person = await f.account('staff-life');
    await f.sql(`INSERT INTO cv_recruit.staff VALUES('${person.id}','review',now()+interval '1 hour')`);
    const { org } = await f.change('lab-founder', 'createOrg', { name: 'Orchid Studio' });
    await f.change('lab-founder', 'submitOrg', { org, revision: 1 });
    const p = await account('staff-life', 390, true, false, 'review');
    const app = p.locator('.staff-console');
    const back = p.locator('a[href="/dashboard?personal=1"]');
    const clear = async () => {
      assert.equal(await p.locator('[data-ticket],.staff-work article, .staff-work textarea').count(),0);
      assert.doesNotMatch(await app.innerText(),/Orchid Studio|Local private draft/);
    };
    async function screenshots(duty) {
      for (const [lang, button] of [['zh','中文'], ['en','English']]) {
        await press(p,button);
        assert.equal(await p.getByRole('button',{name:button,exact:true}).getAttribute('aria-pressed'),'true');
        await p.getByRole('heading',{name:lang==='zh'?'管理工作台':'Staff console',exact:true}).waitFor();
        for (const width of [320,390,768,1280]) {
          await p.setViewportSize({width,height:900});
          await p.evaluate(()=>document.fonts.ready);
          assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
          await p.screenshot({path:output+'/management-'+duty+'-'+lang+'-'+width+'.png',fullPage:true});
        }
      }
      await press(p,'中文');
    }
    await p.getByText('Orchid Studio · v2',{exact:true}).waitFor();
    await screenshots('review');
    await p.locator('.staff-work textarea').fill('Local private draft');
    await p.context().setOffline(true);
    await p.getByText(/已暂停访问/).waitFor();
    await clear();
    await p.context().setOffline(false);
    await p.getByText('Orchid Studio · v2',{exact:true}).waitFor();
    assert.equal(await p.locator('.staff-work textarea').inputValue(),'');
    await back.focus();
    await p.keyboard.press('Enter');
    await p.waitForURL(origin+'/dashboard?personal=1');
    await p.waitForLoadState('networkidle');
    await p.locator('a[href="/dashboard/management"]').waitFor();
    await p.goBack();
    await p.waitForURL(origin+'/dashboard/management');
    await p.getByText('Orchid Studio · v2',{exact:true}).waitFor();
    await p.goForward();
    await p.waitForURL(origin+'/dashboard?personal=1');
    await p.waitForLoadState('networkidle');
    await p.locator('a[href="/dashboard/management"]').click();
    await p.getByText('Orchid Studio · v2',{exact:true}).waitFor();
    await f.sql(`UPDATE cv_recruit.staff SET duty='operations' WHERE account='${person.id}'`);
    await p.getByText(/当前职责或功能范围/).waitFor();
    await clear();
    await p.reload();
    await p.getByText('本页暂无工单。',{exact:true}).waitFor();
    await screenshots('operations');
    assert.doesNotMatch(await app.innerText(),/独立审核队列|Orchid Studio/);
    await f.sql(`UPDATE cv_recruit.staff SET expires=clock_timestamp()-interval '1 second' WHERE account='${person.id}'`);
    await p.getByText(/当前职责或功能范围/).waitFor();
    await clear();
    const status=await p.evaluate(async()=> (await fetch('/dashboard/management?duty=operations',{cache:'no-store'})).status);
    assert.equal(status,403);
    await back.click();
    await p.waitForURL(origin+'/dashboard?personal=1');
    await p.waitForLoadState('networkidle');
    await p.locator('a[href="/dashboard/recruitment"]').waitFor();
    assert.equal(await p.locator('a[href="/dashboard/management"]').count(),0);
    await p.goto(origin+'/account');await press(p,'退出登录');await p.waitForURL('**/login');
  });

test('P45 personal shortcut protects an unsaved draft; another tab signing out clears the queue',
  { timeout: 105000 }, async t=>{
    const {f,account}=await browse(t);
    const r=await f.account('tab-reviewer');
    await f.sql(`INSERT INTO cv_recruit.staff VALUES('${r.id}','review',now()+interval '1 hour')`);
    const {org}=await f.change('tab-company','createOrg',{name:'Review only'});
    await f.change('tab-company','submitOrg',{org,revision:1});
    const p=await account('tab-reviewer',1280,true,false,'review');
    await p.getByText('Review only · v2',{exact:true}).waitFor();
    await p.locator('a[href="/dashboard?personal=1"]').click();
    await p.locator('a[href="/dashboard/recruitment"]').click();
    await p.check('[data-choice=skills-react]');
    let prompts=0;
    p.once('dialog',d=>{ prompts++;return d.dismiss(); });
    await p.locator('[data-staff-panel]').click();
    assert.equal(prompts,1);
    assert.ok(await p.isChecked('[data-choice=skills-react]'));
    assert.equal(p.url(),origin+'/dashboard/recruitment');
    p.once('dialog',d=>d.accept());
    await p.locator('[data-staff-panel]').click();
    await p.getByText('Review only · v2',{exact:true}).waitFor();
    const other=await p.context().newPage();
    const errors=[];
    other.on('pageerror', e => errors.push(e.name));
    await other.goto(origin+'/account');
    await press(other,'退出登录');
    await other.waitForURL('**/login');
    await p.getByText(/账户会话已改变|登录已过期/).waitFor();
    assert.equal(await p.locator('.staff-work').count(),0);
    assert.doesNotMatch(await p.locator('.staff-console').innerText(),/Review only/);
    await p.goto(origin+'/dashboard/management');
    await p.waitForURL(origin+'/login');
    assert.deepEqual(errors,[]);
  });

test('P51 home presents actual consent, protects edits and separates the three destinations', { timeout: 135000 }, async t => {
  const reads = [];
  const { account, f } = await browse(t, op => reads.push(op));
  const p = await account('home-p51', 390, false, false, null, true);
  const home = p.locator('.job-home');
  const primary = home.locator('a.dashboard-action-primary');
  const capture = async (name) => {
    for (const width of [320,390,768,1440,1920]) {
      await p.setViewportSize({width,height:840});
      await p.evaluate(() => document.fonts.ready);
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name+width);
      await p.screenshot({ path: output+'/p51-'+name+'-'+width+'.png' });
    }
  };
  await home.locator('[data-visible=false]').waitFor();
  assert.equal(await primary.innerText(),'设置求职偏好');
  assert.equal(await home.locator('[data-invites=false]').innerText(),'不可邀请');
  assert.equal(await home.locator('.dashboard-action-primary').count(),1);
  assert.equal(await p.locator('[data-staff-panel], [name=org], [data-team]').count(),0);
  assert.equal(reads.some(op=>['organizations','desk','teamInbox','reviewQueue','usage','inbox','self'].includes(op)),false);
  await capture('new-zh');
  await press(p, 'English');
  await capture('new-en');
  assert.equal(await home.locator('[data-invites=false]').innerText(),'Invitations disabled');
  await press(p, '中文');
  await primary.press('Enter');
  await p.waitForURL(origin+'/dashboard/recruitment');
  const next=p.locator('[data-profile-next]');
  await next.waitFor();
  assert.deepEqual(await p.locator('.profile-next li').allTextContents(),
    ['完善求职资料','预览企业可见内容','确认授权']);
  assert.equal(await next.innerText(),'完善求职资料');
  assert.equal(await p.locator('#career-consent,[data-staff-panel]').count(),0);
  assert.equal(await p.getByRole('button',{name:/暂停展示|退出人才库|撤回联系许可/}).count(),0);
  for(const lang of ['中文','English']){
    await press(p,lang);
    for(const width of [320,390,768,1440]){
      await p.setViewportSize({width,height:780});
      await p.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
      for(const selector of ['[data-visible=false]','[data-invites=false]','[data-profile-next]']) {
        assert.ok(await p.locator(selector).evaluate(el=>{
          const r=el.getBoundingClientRect();
          return r.top>=0 && r.bottom<=innerHeight && document.documentElement.scrollWidth<=innerWidth;
        }),lang+width+' '+selector);
      }
      if(width===390)await p.screenshot({path:output+'/job-start-'+(lang==='中文'?'zh':'en')+'.png'});
    }
  }
  await press(p,'中文');
  await next.press('Enter');
  assert.equal(await p.evaluate(()=>document.activeElement.id),'career-roles');
  await p.check('[data-choice=skills-react]');
  assert.equal(await p.locator('a[href^="/dashboard/enterprise"]').count(),0);
  const switcher = p.locator('.workspace-switch a[href="/dashboard"]');
  let prompts=0;
  p.once('dialog',d=>{prompts++;return d.dismiss();});
  await switcher.click();
  assert.equal(prompts,1);
  assert.equal(await p.isChecked('[data-choice=skills-react]'),true);
  await p.check('[data-choice=skills-sql]');
  await p.click('[data-action=save]');
  await p.waitForSelector('#career-consent > summary:focus');
  assert.equal(await next.innerText(),'预览企业可见内容');
  assert.equal(await p.locator('#career-consent input:checked').count(),0);
  assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.cards'),'0');
  await p.check('[data-show=skills]');
  assert.ok(await p.isDisabled('[data-action=approve]'));
  await p.check('[name=search]');
  await p.selectOption('[name=contact]','on');
  assert.ok(await p.isDisabled('[data-action=approve]'));
  await p.check('[name=agree]');
  await p.click('[data-action=approve]');
  await p.locator('[data-invites=true]').waitFor();
  assert.equal(await next.count(),0);
  for (const name of ['暂停展示','退出人才库','撤回联系许可'])
    assert.ok(await p.getByRole('button',{name,exact:true}).isVisible());
  await p.locator('.workspace-switch a[href="/dashboard"]').click();
  await home.locator('[data-invites=true]').waitFor();
  assert.equal(await primary.innerText(),'查看企业看到的资料');
  await capture('active-zh');
  await home.locator('a[href$="#invitations"]').click();
  await p.locator('[name=accepting]').waitFor();
  p.once('dialog',d=>d.accept());
  await p.uncheck('[name=accepting]');
  await p.getByText(/已停止接收/).waitFor();
  await p.goto(origin+'/dashboard');
  await home.locator('[data-visible=true]').waitFor();
  await home.locator('[data-invites=false]').waitFor();
  await primary.click();
  await press(p, '暂停展示');
  await p.getByRole('heading',{name:'已暂停',exact:true}).waitFor();
  assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.cards'),'0');
  await switcher.press('Enter');
  await home.locator('[data-visible=false]').waitFor();
  await enterEnterprise(p);
  await p.waitForURL(origin+'/dashboard/enterprise');
  await p.locator('.enterprise-shell .enterprise-entry').waitFor();
  assert.equal(await p.locator('.job-home, [data-choice], .staff-work').count(),0);
  assert.equal(await p.locator('a[href*="personal=1"]').count(),0);
  await p.goto(origin+'/dashboard?personal=1');
  await home.locator('[data-visible=false]').waitFor();
  await p.goBack();
  await p.locator('.enterprise-shell .enterprise-entry').waitFor();
  await p.reload();
  await p.locator('.enterprise-shell .enterprise-entry').waitFor();
  await p.goto(origin+'/account');
  await press(p,'退出登录');
  await p.waitForURL('**/login');
});

test('P86 signed member summary drives the real enterprise page without account usage or ledger data',
  { timeout: 145000 }, async t => {
    const calls = [];
    const {f, account} = await browse(t,(op,status)=>calls.push([op,status]),'member-v1');
    const { memberAccess } = await import('../../scripts/recruitment/member-access.mjs');
    await f.sql("SET ecv.member_access='isolated-apply';"+memberAccess('apply'));
    const reviewer=await f.account('p86-review');
    await f.sql(`INSERT INTO cv_recruit.staff VALUES('${reviewer.id}','review',now()+interval '1 hour')`);
    const {org}=await f.change('p86-owner','createOrg',{name:'Pine and Laurel'});
    await f.change('p86-owner','submitOrg',{org,revision:1});
    await f.change('p86-review','approve',{org,revision:2,human:true});
    const {application}=await f.change('p86-hr','apply',{org});
    await f.change('p86-owner','admit',{org,id:application,revision:3,access:'hr',human:true});
    const {id:job}=await f.change('p86-owner','saveJob',{
      org,revision:0,title:'Web development',
      spec:{roles:[],skills:['react'],cities:[],type:[],years:null},
    });
    const p=await account('p86-hr',390,true,false,null,true);
    // The admitted HR member lands directly in the organization, including on mobile.
    await p.locator('.enterprise-shell').waitFor();
    assert.equal(await p.locator('.job-home, a[href*="personal=1"]').count(),0);
    await p.goto(origin+'/dashboard/enterprise');
    await p.waitForURL(origin+'/dashboard/enterprise');
    await p.locator('[data-capacity=unallocated]').waitFor();
    assert.equal(await p.locator('.capacity-facts').count(),0);
    await section(p,'jobs');
    await p.locator('[data-job="'+job+'"]').click();
    const create = p.getByRole('button',{name:'创建任务草稿',exact:true});
    await create.waitFor();
    assert.ok(await create.isDisabled());
    await f.sql(`INSERT INTO cv_recruit.limits VALUES('team:${org}',1,1,now()+interval '1 hour',1)`);
    await p.locator('[data-capacity=ready]').waitFor();
    assert.ok(await create.isEnabled());
    await p.fill('[name=task-name]','User interface review');
    await create.click();
    await p.locator('[data-capacity=exhausted]').waitFor();
    await p.getByText(/本月额度已用完/).waitFor();
    p.once('dialog',d=>d.accept());
    await press(p,'确认启动');
    await p.getByRole('button',{name:'暂停任务',exact:true}).waitFor();
    await p.getByText('活动名额已满。',{exact:true}).waitFor();
    await p.evaluate(() => window.scrollTo({top:0,behavior:'instant'}));
    await p.screenshot({path:output+'/member-full-zh-390.png'});
    await press(p,'English');
    await p.getByText(/Monthly units used up/).waitFor();
    await p.setViewportSize({width:1440,height:900});
    await p.screenshot({path:output+'/member-full-en-1440.png'});
    await f.sql(`UPDATE cv_recruit.limits SET expires=clock_timestamp()-interval '1 second' WHERE scope='team:${org}'`);
    await p.locator('[data-capacity=expired]').waitFor();
    await press(p,'Pause');
    await p.getByRole('button',{name:'Resume',exact:true}).waitFor();
    assert.ok(await p.getByRole('button',{name:'Resume',exact:true}).isDisabled());
    p.once('dialog',d=>d.accept());
    await press(p,'Cancel task');
    await p.getByText(/Cancelled/).first().waitFor();
    assert.equal((await f.post('p86-owner',{op:'usage',org})).used,1);
    assert.equal(calls.filter(([op])=>op==='usage').length,0);
    assert.ok(calls.some(([op,status])=>op==='taskAccess'&&status===200));
    assert.equal(calls.filter(([op])=>op==='newTask').length,1);
    assert.equal(await p.locator('.capacity-facts').count(),0);
    await p.goto(origin+'/account');
    await press(p,'Sign out');
    await p.waitForURL('**/login');
  });
