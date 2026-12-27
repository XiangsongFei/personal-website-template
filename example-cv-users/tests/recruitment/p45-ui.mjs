// Browser-only component mount. No application route or external network.
// Same isolated Worker, signed sessions, RPC and PostgreSQL as the careers suite.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import { origin, setup } from './worker.mjs';
import { workspaceScopeHeader } from '../../lib/editor/introduction-dto.ts';

const output = process.env.P45_SHOTS ?? '.runtime/p45';
mkdirSync(output, { recursive: true });
const bundle = await build({
  stdin: {
    contents: `
    import { createRoot } from 'react-dom/client';
    import { UiLocaleProvider } from './app/_components/ui-locale';
    import './app/users.css';
    import './app/dashboard.css';
    import './app/dashboard/talent/talent.css';
    import './app/dashboard/matching/matching.css';
    import './app/dashboard/recruitment/careers.css';
    import {StaffConsole} from './app/dashboard/recruitment/staff-console';
    const root=createRoot(document.getElementById('app'));
    window.mount=props=>root.render(<UiLocaleProvider pageTitle="dashboard"><StaffConsole {...props}/></UiLocaleProvider>);
  `,
    loader: 'tsx',
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  outdir: 'unused',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
});
const button = (p, name) => p.getByRole('button', { name, exact: true });
const text = (p, s) => p.getByText(s, { exact: true }).waitFor();
const confirm = (p, ok = true) =>
  p.once('dialog', (d) => (ok ? d.accept() : d.dismiss()));
const stages = [8, 9, 10, 11, 12, 13];

async function mountStaff(t, duty) {
  const f = await setup(t);
  await f.open();
  const { visit, scope } = await f.session('staff');
  const { id } = await f.login('staff', false);
  async function assign(next) {
    assert.ok([null, 'review', 'operations'].includes(next));
    if (!next)
      return f.sql(`DELETE FROM cv_recruit.staff WHERE account='${id}'`);
    return f.sql(`INSERT INTO cv_recruit.staff VALUES('${id}','${next}',now()+interval '30 minutes')
      ON CONFLICT (account) DO UPDATE SET duty=EXCLUDED.duty, expires=EXCLUDED.expires`);
  }
  await assign(duty);
  const browser = await chromium.launch({
    ...(process.env.RECRUITMENT_BROWSER === 'chrome' ? { channel: 'chrome' } : {}),
    args: [
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-background-networking',
    ],
  });
  const p = await browser.newPage({
    locale: 'zh-CN',
    serviceWorkers: 'block',
    viewport: { width: 390, height: 800 },
  });
  p.setDefaultTimeout(13500);
  const errors = [],
    calls = [];
  const hooks = {};
  p.on('pageerror', (e) => errors.push(e.name));
  t.after(async () => {
    await browser.close();
    assert.deepEqual(errors, []);
    assert.deepEqual(
      calls.filter(
        (k) =>
          ![
            'modules',
            'reviewQueue',
            'desk',
            'approve',
            'reject',
            'resolve',
            'receipt',
            'holdOrg',
            'holdSender',
            'releaseHold',
          ].includes(k),
      ),
      [],
    );
  });
  await p.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (url.origin !== origin) {
      errors.push('external');
      return route.abort();
    }
    if (req.method() === 'GET' && url.pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html lang="zh-CN"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><div id="app"></div></html>',
      });
    if (
      req.method() !== 'POST' ||
      url.pathname !== '/api/recruitment' ||
      req.headers()[workspaceScopeHeader.toLowerCase()] !== scope
    ) {
      errors.push('unexpected route or scope');
      return route.abort();
    }
    const body = req.postDataJSON();
    calls.push(body.op);
    if (hooks.before && (await hooks.before(route, body.op))) return;
    const response = await visit(url.pathname, body, 'POST', {
      [workspaceScopeHeader]: req.headers()[workspaceScopeHeader.toLowerCase()],
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    if (hooks.after && (await hooks.after(route, body.op, response.status)))
      return;
    return route.fulfill({
      status: response.status,
      contentType: 'application/json',
      body: bytes,
    });
  });
  await p.goto(origin + '/');
  for (const file of bundle.outputFiles) {
    if (file.path.endsWith('.css')) await p.addStyleTag({ content: file.text });
    else await p.addScriptTag({ content: file.text });
  }
  const render = (role = duty, enabled = stages) =>
    p.evaluate((props) => window.mount(props), { scope, duty: role, enabled });
  const direct = async (body, status) => {
    const res = await visit('/api/recruitment', body);
    assert.equal(res.status, status, body.op);
    await res.arrayBuffer();
  };
  return { f, p, calls, hooks, render, assign, direct, id };
}
async function application(f, key = 'orchid', name = 'Orchid Studio') {
  const { org } = await f.change(key, 'createOrg', {
    name,
    profile: { city: '杭州', responsibility: 'Synthetic applicant' },
  });
  await f.change(key, 'submitOrg', { org, revision: 1 });
  return org;
}
async function layout(p, name) {
  const back = p.locator('a[href="/dashboard?personal=1"]');
  assert.equal(await back.count(), 1);
  assert.equal(
    await p
      .locator(
        '[data-staff-panel],input[name=org],input[name=accepting],[data-action=save],.dashboard-sidebar',
      )
      .count(),
    0,
  );
  assert.doesNotMatch(
    await p.locator('main').innerText(),
    /求职资料|站内意向|企业与招聘|提交服务问题|提交问题类别|Report an issue|Submit category|My profile|Contact requests/,
  );
  for (const width of [320, 360, 390, 430, 768, 820, 1024, 1280, 1440, 1920]) {
    await p.setViewportSize({ width, height: 840 });
    await p.evaluate(() => document.fonts.ready);
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      name + ' overflow ' + width,
    );
    const missed = await p
      .locator('a,button:enabled,textarea,select,summary')
      .evaluateAll((nodes) =>
        nodes
          .filter((n) => {
            const r = n.getBoundingClientRect();
            return (
              r.height > 0 &&
              (r.left < 0 || r.right > innerWidth || r.height < 44)
            );
          })
          .map((n) => n.tagName),
      );
    assert.deepEqual(missed, [], name + ' target ' + width);
    if ([390, 1280].includes(width))
      await p.screenshot({
        path: output + '/' + name + '-' + width + '.png',
        fullPage: true,
      });
  }
}
test(
  'P45 reviewer only: bilingual queue, keyboard navigation, rejection and approval',
  { timeout: 100000 },
  async (t) => {
    const { f, p, calls, render, direct } = await mountStaff(t, 'review');
    await render();
    await text(p, '暂无待审申请。');
    await direct({ op: 'desk', page: 0 }, 403);
    const org = await application(f);
    await text(p, 'Orchid Studio · v2');
    await layout(p, 'review-zh');
    await button(p, 'English').press('Enter');
    await text(p, 'Independent reviewer');
    await layout(p, 'review-en');
    assert.ok(!calls.includes('desk'));
    await p.locator('a[href="#staff-work"]').press('Enter');
    await p.waitForFunction(() => document.activeElement.id === 'staff-work');
    await p.keyboard.press('Tab');
    assert.equal(
      await p.evaluate(() => document.activeElement.tagName),
      'SUMMARY',
    );
    await p.keyboard.press('Enter');
    await text(p, 'Recruiting responsibility · Synthetic applicant');
    const reason = p.getByLabel('Reason for rejection');
    await reason.fill('    ');
    assert.ok(await button(p, 'Reject').isDisabled());
    await reason.fill('Please check the city');
    confirm(p, false);
    await button(p, 'Reject').press('Enter');
    assert.equal(calls.filter((k) => k === 'reject').length, 0);
    confirm(p);
    await button(p, 'Reject').click();
    await text(p, 'No pending applications.');
    const team = (await f.post('orchid', { op: 'organizations' }))[0];
    assert.equal(team.reason, 'Please check the city');
    assert.equal(team.state, 'rejected');
    await f.change('orchid', 'submitOrg', { org, revision: team.revision });
    await button(p, 'Verify and approve').waitFor();
    assert.equal(await reason.inputValue(), '');
    confirm(p);
    await button(p, 'Verify and approve').press('Enter');
    await text(p, 'No pending applications.');
    assert.equal(
      (await f.post('orchid', { op: 'organizations' }))[0].state,
      'approved',
    );
    assert.equal(calls.filter((k) => k === 'approve').length, 1);
  },
);

test(
  'P45 operator only: case history, human decisions and a lost receipt',
  { timeout: 100000 },
  async (t) => {
    const { f, p, calls, hooks, render, direct } = await mountStaff(
      t,
      'operations',
    );
    await render();
    await text(p, '本页暂无工单。');
    await text(p, '暂无操作记录。');
    await direct({ op: 'reviewQueue' }, 403);
    await f.change('reporter', 'report', {
      subject: 'access',
      note: 'Synthetic case ' + '合成情景'.repeat(45),
    });
    const item = p.locator('[data-ticket]');
    await item.waitFor();
    await layout(p, 'desk-zh');
    await button(p, 'English').press('Enter');
    await text(p, 'Operations staff');
    await layout(p, 'desk-en');
    assert.equal(await p.locator('[name=review-reason]').count(), 0);
    assert.equal(await p.getByText('Verification queue').count(), 0);
    await p.locator('a[href="#staff-history"]').press('Enter');
    await p.waitForFunction(
      () => document.activeElement.id === 'staff-history',
    );
    confirm(p, false);
    await button(p, 'Start manual review').click();
    assert.ok(!calls.includes('resolve'));
    confirm(p);
    await button(p, 'Start manual review').click();
    await item.getByText(/Under manual review/).waitFor();
    await p.locator('textarea').fill('Case checked');
    hooks.after = async (route, op) => {
      if (op !== 'resolve') return false;
      delete hooks.after;
      await route.abort('connectionfailed');
      return true;
    };
    confirm(p);
    await button(p, 'Close case').click();
    await button(p, 'Check receipt').waitFor();
    assert.equal(await item.count(), 0);
    await button(p, 'Check receipt').press('Enter');
    await item.getByText(/Closed/).waitFor();
    const [r] = await f.post('reporter', { op: 'reports' });
    assert.equal(r.state, 'closed');
    assert.equal(r.response, 'Case checked');
    assert.equal(calls.filter((k) => k === 'resolve').length, 2);
    assert.equal(calls.filter((k) => k === 'receipt').length, 1);
    assert.ok(!calls.includes('reviewQueue'));
  },
);

const expectCleared = async (p) => {
  assert.equal(
    await p
      .locator(
        '#staff-work, .staff-role, [data-ticket], main article, main textarea, main select',
      )
      .count(),
    0,
  );
  assert.doesNotMatch(
    await p.locator('main').innerText(),
    /Orchid Studio|Synthetic applicant|Restricted draft|Case note/,
  );
};
test(
  'P45 no staff, wrong duty and disabled stages cannot request or operate on a queue',
  { timeout: 65000 },
  async (t) => {
    const { f, p, calls, render, direct, assign } = await mountStaff(t, null);
    await render('operations', [9]);
    await text(p, '此工作台暂未开放。');
    assert.equal(calls.length, 0);
    await render('review');
    await button(p, '重新检查').waitFor();
    await expectCleared(p);
    await direct({ op: 'reviewQueue' }, 403);
    await direct({ op: 'desk', page: 0 }, 403);
    await assign('operations');
    await button(p, '重新检查').press('Enter');
    await button(p, '重新检查').waitFor();
    await expectCleared(p);
    assert.ok(calls.every((x) => x === 'modules'));
    await f.sql(
      'UPDATE cv_recruit.rollout SET enabled=false,everyone=false WHERE stage=13',
    );
    await render('operations');
    await button(p, '重新检查').waitFor();
    await expectCleared(p);
    assert.ok(calls.every((x) => x === 'modules'));
    await direct({ op: 'desk', page: 0 }, 403);
    await f.open();
    await button(p, '重新检查').click();
    await text(p, '本页暂无工单。');
    assert.ok(calls.includes('desk'));
    await render('operations', []);
    await text(p, '此工作台暂未开放。');
    await expectCleared(p);
  },
);

test(
  'P45 changing actual staff duty clears drafts and old buttons, expires on the live poll',
  { timeout: 72000 },
  async (t) => {
    const { f, p, render, direct, assign, id, calls } = await mountStaff(
      t,
      'review',
    );
    const org = await application(f);
    await f.change('reporter', 'report', {
      subject: 'company',
      note: 'Case note',
    });
    await render();
    await text(p, 'Orchid Studio · v2');
    await p.locator('textarea').fill('Restricted draft');
    await assign('operations');
    await button(p, '重新检查').waitFor();
    await expectCleared(p);
    await direct(
      {
        op: 'approve',
        org,
        revision: 2,
        human: true,
        request: crypto.randomUUID(),
      },
      403,
    );
    await render('operations');
    await text(p, 'Case note');
    assert.ok(!calls.includes('approve'));
    assert.equal(await p.locator('textarea').inputValue(), '');
    assert.equal(await p.getByText('独立审核队列').count(), 0);
    await f.sql(
      `UPDATE cv_recruit.staff SET expires=now()-interval '1 second' WHERE account='${id}'`,
    );
    await button(p, '重新检查').waitFor();
    await expectCleared(p);
    await direct({ op: 'desk', page: 0 }, 403);
  },
);

test(
  'P45 loading, rejected module refresh, queue failure and keyboard retry never reuse stale data',
  { timeout: 70000 },
  async (t) => {
    const { f, p, render, hooks, calls } = await mountStaff(t, 'review');
    await application(f);
    const gate = Promise.withResolvers();
    hooks.before = async (route, op) => {
      if (op === 'modules') {
        delete hooks.before;
        await gate.promise;
      }
      return false;
    };
    await render();
    try {
      await text(p, '正在核对职责和权限…');
      await expectCleared(p);
      assert.ok(!calls.includes('reviewQueue'));
      await p.screenshot({ path: output + '/checking.png' });
    } finally {
      gate.resolve();
    }
    await text(p, 'Orchid Studio · v2');
    await p.locator('textarea').fill('Restricted draft');
    const fail = (name, status) => async (route, op) => {
      if (op !== name) return false;
      delete hooks.before;
      await route.fulfill({
        status,
        json: { error: 'Private payload must not render' },
      });
      return true;
    };
    hooks.before = fail('modules', 503);
    await p.getByText(/暂时无法确认权限/).waitFor();
    await expectCleared(p);
    assert.doesNotMatch(await p.locator('main').innerText(), /Private payload/);
    await p.screenshot({ path: output + '/access-error.png' });
    hooks.before = fail('reviewQueue', 503);
    await button(p, '重新检查').press('Enter');
    await p.locator('#staff-work [role=alert]').waitFor();
    assert.equal(await p.locator('article').count(), 0);
    await button(p, '重新检查').click();
    await text(p, 'Orchid Studio · v2');
    assert.equal(await p.locator('textarea').inputValue(), '');
    await p.context().setOffline(true);
    await p.getByText(/已暂停访问/).waitFor();
    await expectCleared(p);
    await p.context().setOffline(false);
    await text(p, 'Orchid Studio · v2');
    hooks.before = fail('modules', 401);
    await text(p, '重新登录');
    await expectCleared(p);
    assert.equal(await p.locator('a[href="/login"]').count(), 1);
  },
);

test(
  'P45 preflight catches revocation between render and confirmation and ignores late responses',
  { timeout: 80000 },
  async (t) => {
    const { f, p, calls, render, assign, hooks } = await mountStaff(
      t,
      'review',
    );
    await application(f);
    await render();
    await text(p, 'Orchid Studio · v2');
    const gate = Promise.withResolvers(),
      entered = Promise.withResolvers();
    hooks.before = async (route, op) => {
      if (op === 'modules') {
        delete hooks.before;
        entered.resolve();
        await gate.promise;
      }
      return false;
    };
    confirm(p);
    await button(p, '已核实并批准').click();
    try {
      await entered.promise;
      assert.ok(await button(p, '已核实并批准').isDisabled());
      await render('operations');
      await button(p, '重新检查').waitFor();
      await expectCleared(p);
    } finally {
      gate.resolve();
    }
    await render('review');
    await text(p, 'Orchid Studio · v2');
    assert.ok(!calls.includes('approve'));
    const count = calls.filter((v) => v === 'modules').length;
    await assign(null);
    confirm(p);
    await button(p, '已核实并批准').press('Enter');
    await button(p, '重新检查').waitFor();
    assert.ok(calls.filter((v) => v === 'modules').length > count);
    await expectCleared(p);
    assert.ok(!calls.includes('approve'));
    assert.equal(
      (await f.post('orchid', { op: 'organizations' }))[0].state,
      'pending',
    );
  },
);

test(
  'P45 stale access after preflight is rejected by Worker and leaves application pending',
  { timeout: 60000 },
  async (t) => {
    const { f, p, hooks, render, assign } = await mountStaff(t, 'review');
    await application(f);
    await render();
    await text(p, 'Orchid Studio · v2');
    const writes = [];
    hooks.before = async (route, op) => {
      if (op === 'approve') await assign(null);
      return false;
    };
    hooks.after = async (route, op, status) => {
      if (op === 'approve') writes.push(status);
      return false;
    };
    confirm(p);
    await button(p, '已核实并批准').click();
    await button(p, '重新检查').waitFor();
    await expectCleared(p);
    assert.deepEqual(writes, [403]);
    assert.equal(
      (await f.post('orchid', { op: 'organizations' }))[0].state,
      'pending',
    );
  },
);

test(
  'P45 linked case follows stage restrictions, requires reason and respects release',
  { timeout: 95000 },
  async (t) => {
    const { f, p, calls, render } = await mountStaff(t, 'operations');
    const reviewer = await f.account('reviewer');
    await f.sql(
      `INSERT INTO cv_recruit.staff VALUES('${reviewer.id}','review',now()+interval '30 minutes')`,
    );
    const org = await application(f);
    await f.change('reviewer', 'approve', { org, revision: 2, human: true });
    const spec = {
      skills: ['react'],
      roles: [],
      cities: [],
      type: [],
      years: null,
    };
    await f.change('candidate', 'saveDraft', {
      revision: 0,
      spec,
      details: { summary: 'Do not show this private paragraph' },
    });
    await f.change('candidate', 'publishCard', {
      revision: 1,
      preview: spec,
      agree: true,
      show: ['skills'],
      contact: true,
      search: true,
      consentVersion: 1,
    });
    const {
      items: [card],
    } = await f.post('orchid', { op: 'browse', org, page: 0 });
    const { id } = await f.change('orchid', 'propose', {
      org,
      id: card.id,
      revision: card.revision,
      human: true,
    });
    await f.change('candidate', 'report', {
      id,
      subject: 'contact',
      note: 'Synthetic contact report',
    });
    await render('operations', [13]);
    await text(p, 'Synthetic contact report');
    confirm(p);
    await button(p, '开始人工处理').click();
    await p
      .locator('[data-ticket]')
      .getByText(/人工处理中/)
      .waitFor();
    assert.equal(await p.locator('[name=review-reason]').count(), 0);
    await render();
    const hold = button(p, '暂停发件人招聘');
    await hold.waitFor();
    assert.ok(await hold.isDisabled());
    await p.selectOption('[name=review-reason]', 'safety');
    confirm(p, false);
    await hold.click();
    assert.ok(!calls.includes('holdSender'));
    confirm(p);
    await hold.click();
    await p
      .locator('[data-ticket]')
      .getByText('限制发件人招聘', { exact: true })
      .waitFor();
    await f.post('orchid', { op: 'browse', org, page: 0 }, 403);
    assert.doesNotMatch(
      await p.locator('main').innerText(),
      /Do not show this private paragraph/,
    );
    await p.screenshot({ path: output + '/linked.png', fullPage: true });
    await p.selectOption('[name=review-reason]', 'verification');
    confirm(p);
    await button(p, '解除招聘限制').click();
    await p
      .locator('[data-ticket]')
      .getByText('已解除限制', { exact: true })
      .waitFor();
    await f.post('orchid', { op: 'browse', org, page: 0 });
    assert.equal(calls.filter((k) => k === 'holdSender').length, 1);
    assert.equal(calls.filter((k) => k === 'releaseHold').length, 1);
  },
);

test(
  'P45 malformed queue responses show no action or partial case, retry reads fresh data',
  { timeout: 65000 },
  async (t) => {
    const { f, p, hooks, render, assign } = await mountStaff(t, 'review');
    await application(f);
    const breakRead = (target) => async (route, op) => {
      if (op !== target) return false;
      delete hooks.before;
      await route.fulfill({
        status: 200,
        json:
          target === 'desk'
            ? { cases: [{ note: 'Case note' }] }
            : [{ name: 'Orchid Studio' }],
      });
      return true;
    };
    hooks.before = breakRead('reviewQueue');
    await render();
    await button(p, '重新检查').waitFor();
    assert.equal(await p.locator('article').count(), 0);
    assert.doesNotMatch(await p.locator('main').innerText(), /Orchid Studio/);
    await button(p, '重新检查').click();
    await text(p, 'Orchid Studio · v2');
    await assign('operations');
    hooks.before = breakRead('desk');
    await render('operations');
    await button(p, '重新检查').waitFor();
    assert.equal(await p.locator('article').count(), 0);
    assert.doesNotMatch(await p.locator('main').innerText(), /Case note/);
    await button(p, '重新检查').click();
    await text(p, '本页暂无工单。');
  },
);

test(
  'P45 page suspension and natural inactivity clear content before fresh access checks',
  { timeout: 195000 },
  async (t) => {
    const { f, p, calls, render, assign } = await mountStaff(t, 'review');
    await application(f);
    await render();
    await text(p, 'Orchid Studio · v2');
    await p.locator('textarea').fill('Restricted draft');
    await p.evaluate(() =>
      window.dispatchEvent(
        new PageTransitionEvent('pagehide', { persisted: true }),
      ),
    );
    await p.getByText(/已暂停访问/).waitFor();
    await expectCleared(p);
    await p.evaluate(() =>
      window.dispatchEvent(
        new PageTransitionEvent('pageshow', { persisted: true }),
      ),
    );
    await text(p, 'Orchid Studio · v2');
    assert.equal(await p.locator('textarea').inputValue(), '');
    // The inactivity detector listens to keydown, pointerdown and wheel.
    // fill() alone emits input without necessarily generating any of these.
    await p.locator('textarea').focus();
    const begin = Date.now();
    await p.locator('textarea').pressSequentially('Restricted draft');
    assert.equal(await p.locator('textarea').inputValue(), 'Restricted draft');
    await button(p, '重新核对权限').waitFor({ timeout: 145000 });
    console.log('P45 natural idle elapsed ms', Date.now() - begin);
    assert.ok(Date.now() - begin >= 120000);
    await expectCleared(p);
    const n = calls.length;
    await assign(null);
    await p.waitForTimeout(5000);
    assert.equal(calls.length, n);
    await button(p, '重新核对权限').press('Enter');
    await button(p, '重新检查').waitFor();
    await expectCleared(p);
    assert.deepEqual(calls.slice(n), ['modules']);
  },
);
