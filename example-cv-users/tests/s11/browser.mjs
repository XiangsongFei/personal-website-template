import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import { TEST_PASSWORD } from '../auth-fixture.mjs';
import { matchingApp } from '../../scripts/s11/app.mjs';
import { profile } from '../s9/fixture.mjs';

const output = process.env.S11_OUTPUT ?? '.runtime/s11-browser';
mkdirSync(output, { recursive: true });
const press = (p, key) =>
  p
    .locator('[data-action=' + key + ']')
    .first()
    .click();
const shot = async (p, file) => {
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await p.screenshot({ path: output + '/' + file + '.png', fullPage: true });
};
test(
  'verified teams, bilingual criteria, personal advice, fresh review and revocation',
  { timeout: 230000 },
  async (t) => {
    const service = await matchingApp(41181, 300);
    let browser;
    t.after(async () => {
      try {
        await browser?.close();
      } finally {
        await service.close();
      }
    });
    browser = await chromium.launch();
    console.log('Chromium', browser.version());
    const { origin } = service;
    const match = origin + '/dashboard/matching';
    const errors = [];
    async function login(tag, width) {
      const ctx = await browser.newContext({
        locale: 'zh-CN',
        viewport: { width, height: 900 },
        hasTouch: width < 800,
        serviceWorkers: 'block',
      });
      const p = await ctx.newPage();
      p.setDefaultTimeout(14000);
      let scope;
      p.on('pageerror', (e) => errors.push(e.message));
      await ctx.route('**/*', (route) => {
        const r = route.request();
        if (new URL(r.url()).origin !== origin) {
          errors.push('unexpected egress');
          return route.abort();
        }
        if (r.url() === origin + '/api/talent') {
          scope = r.headers()['x-workspace-draft-scope'];
          if (
            r.postDataJSON()?.action === 'matching' &&
            /PrivateMarker|looking for|学校|拒绝解析/i.test(r.postData())
          )
            errors.push('raw text in matching command');
        }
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
      await p.locator('a[href="/dashboard/matching"]').click();
      await p.locator('[data-space]').waitFor();
      assert.ok(scope);
      const send = async (data, status = 200) => {
        const r = await p.request.post(origin + '/api/talent', {
          headers: { Origin: origin, 'X-Workspace-Draft-Scope': scope },
          data,
        });
        assert.equal(
          r.status(),
          status,
          data.action + ' ' + data.payload?.action,
        );
        assert.match(r.headers()['cache-control'], /no-store/);
        return r.json();
      };
      const enterprise = (action, fields = {}) =>
        send({
          action: 'enterprise',
          payload: {
            action,
            ...fields,
            ...(action === 'home' ? {} : { request: randomUUID() }),
          },
        });
      return { p, send, enterprise };
    }
    const A = await login('A', 390),
      D = await login('D', 1440),
      G = await login('G', 1024);
    const a = A.p,
      d = D.p;
    const org = (await D.enterprise('home')).orgs[0].id;
    const { site } = await A.send({ action: 'read' });
    const edit = (action, revision, extra = {}) =>
      A.send({ action, site, revision, request: randomUUID(), ...extra });
    await a.fill(
      '#requirement',
      '招聘前端工程师，熟悉 React 和 SQL，至少 3 年经验',
    );
    await press(a, 'parse');
    await press(a, 'compare');
    await a.getByText(/暂无有效的可检索版本/).waitFor();
    await shot(a, 'empty');
    await edit('save', 0, {
      draft: {
        values: {
          roles: 'Frontend',
          type: '全职',
          cities: '深圳',
          skills: 'React',
          name: 'PrivateMarker',
          summary: 'PrivateMarker',
        },
        show: ['roles', 'cities', 'skills', 'type'],
        sources: {},
      },
    });
    await edit('confirm', 1, { agree: true, search: true, contact: true });
    await a.locator('[data-self="2"]').waitFor();
    await a.getByText('技能提示').waitFor();
    assert.ok(
      !(await a.locator('.matching').innerText()).includes('PrivateMarker'),
    );
    await shot(a, 'personal-390');
    await a.fill('#requirement', 'React 或 SQL');
    await press(a, 'parse');
    await press(a, 'compare');
    await a.locator('[data-self="2"] [data-evidence=listed]').waitFor();
    assert.equal(await a.locator('[data-self] [data-evidence]').count(), 1);
    assert.equal(await a.locator('[data-logic]').inputValue(), 'any');
    console.log('self');
    await d.selectOption('[data-space]', org);
    await d.locator('[data-job=new]').waitFor();
    await d.fill('#requirement', '学校 拒绝解析 React');
    await press(d, 'parse');
    await d.getByText(/包含不支持/).waitFor();
    assert.ok(await d.locator('[data-action=save-job]').isDisabled());
    await d.fill(
      '#requirement',
      'Looking for a full-time frontend engineer in Shenzhen with React and SQL, 3 years of experience',
    );
    await d.locator('[data-action=parse]').press('Enter');
    await d.locator('[data-term=skills-sql][aria-pressed=true]').click();
    await d.fill('#match-years', '2');
    await d.screencast.start({
      path: output + '/matching.webm',
      size: { width: 1440, height: 900 },
    });
    await press(d, 'save-job');
    await d.getByText('已保存草稿').waitFor();
    await press(d, 'find');
    const ids = () =>
      d
        .locator('[data-match]')
        .evaluateAll((els) => els.map((x) => x.dataset.match));
    await d.locator('[data-match]').first().waitFor();
    const first = await ids();
    assert.equal(first.length, 10);
    assert.ok(
      !(await d.locator('.matching').innerText()).includes('PrivateMarker'),
    );
    const firstId = first[0];
    const job = await d
      .locator('[data-job][aria-pressed=true]')
      .getAttribute('data-job');
    const detail = {
      action: 'matching',
      payload: {
        action: 'inspect',
        id: firstId,
        version: 2,
        org,
        job,
        revision: 1,
      },
    };
    const row = await D.send(detail);
    assert.equal(row.contact, true);
    assert.deepEqual(row.facts.skills, ['react']);
    await A.send(detail, 403);
    await d.getByRole('button', { name: '下一页' }).click();
    await d.locator('[data-match]').first().waitFor();
    assert.ok(!(await ids()).some((x) => first.includes(x)));
    await d.getByRole('button', { name: '上一页' }).click();
    await d.locator('[data-match]').first().waitFor();
    assert.deepEqual(await ids(), first);
    await d.check('[data-filter=skills]');
    await d.check('[data-filter=cities]');
    await d.check('[data-filter=roles]');
    await d.locator('[data-match]').first().waitFor();
    assert.equal((await ids())[0], firstId);
    await press(d, 'inspect');
    await d.locator('[data-match]').first().waitFor();
    assert.equal((await ids()).length, 1);
    assert.ok(await d.locator('[data-evidence=unknown]').count());
    await d.screencast.stop();
    console.log('review');
    for (const width of [320, 390, 768, 1024, 1440]) {
      await d.setViewportSize({ width, height: 900 });
      await d.evaluate(() => document.fonts.ready);
      assert.ok(
        await d.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        'layout ' + width,
      );
      await shot(d, 'review-' + width);
    }
    await d.getByText('English', { exact: true }).click();
    await d.getByText('Manual review', { exact: false }).first().waitFor();
    await shot(d, 'review-en');
    await d.getByText('中文', { exact: true }).click();
    await D.enterprise('intent', { org, id: firstId, revision: 2 });
    await d.getByText('当前不可联系').waitFor();
    await edit('revoke', 2);
    assert.equal(await D.send(detail), null);
    await d.getByText(/没有匹配结果或授权已失效/).waitFor();
    assert.equal(await d.locator('[data-evidence]').count(), 0);
    await edit('pause', 3);
    await a.getByText(/暂无有效的可检索版本/).waitFor();
    assert.equal(await a.locator('[data-evidence]').count(), 0);
    await d.getByRole('button', { name: '返回本页' }).click();
    await d.locator('[data-match]').first().waitFor();
    assert.ok(!(await ids()).includes(firstId));
    await d.context().setOffline(true);
    await d
      .getByText(/网络或服务异常/)
      .first()
      .waitFor();
    assert.equal((await ids()).length, 0);
    await d.context().setOffline(false);
    await d.locator('[data-job=new]').waitFor();
    console.log('offline recovery');
    const B = await login('B', 390),
      R = await login('R', 768);
    const { org: other } = await B.enterprise('create', { profile });
    await B.enterprise('submit', { org: other, revision: 1 });
    await R.enterprise('approve', { org: other, revision: 2 });
    await B.enterprise('invite', { org: other, tag: 'D', role: 'VIEWER' });
    const ticket = (await D.enterprise('home')).incoming[0];
    await D.enterprise('membersReply', {
      org: other,
      id: ticket.id,
      decision: 'ACCEPTED',
    });
    await d.reload();
    await d.selectOption('[data-space]', other);
    await d.getByText('暂无岗位草稿。').waitFor();
    assert.equal(await d.locator('[data-action=save-job]').count(), 0);
    await D.send(
      { ...detail, payload: { ...detail.payload, org: other } },
      409,
    );
    await d.selectOption('[data-space]', org);
    await d.locator('[data-job="' + job + '"]').click();
    await d.locator('.match-edit > summary').click();
    await d.fill('#match-years', '4');
    await press(d, 'save-job');
    await d
      .locator('[data-job="' + job + '"]')
      .filter({ hasText: 'v2' })
      .waitFor();
    await D.send(detail, 409);
    await Promise.all([a, d, B.p, R.p, G.p].map((p) => p.goto('about:blank')));
    await service.restart();
    await d.goto(match + '?org=' + org);
    await d
      .locator('[data-job="' + job + '"]')
      .filter({ hasText: 'v2' })
      .click();
    await press(d, 'find');
    await d.locator('[data-match]').first().waitFor();
    await G.enterprise('remove', { org, tag: 'D' });
    await D.send(detail, 403);
    await d.getByText(/企业资格或成员权限已失效/).waitFor();
    assert.equal((await ids()).length, 0);
    await shot(d, 'revoked');
    const g = G.p;
    await g.goto(match + '?org=' + org);
    await g.locator('[data-job=new]').click();
    await g.fill('[name=job-name]', 'Orchid');
    await g.fill('#requirement', '   ');
    assert.ok(await g.isDisabled('[data-action=parse]'));
    await g.context().setOffline(true);
    await g
      .getByText(/网络或服务异常/)
      .first()
      .waitFor();
    await g.context().setOffline(false);
    await g.locator('[data-job=new]').waitFor();
    assert.equal(await g.inputValue('[name=job-name]'), 'Orchid');
    await g.selectOption('.match-prompt select', 'mock');
    await g.fill('#requirement', 'React or SQL');
    await press(g, 'parse');
    assert.equal(await g.locator('[data-logic]').inputValue(), 'any');
    await press(g, 'save-job');
    await g.getByText('已保存草稿').waitFor();
    await g.reload();
    await g.fill('input[type=search]', 'orchid');
    await g.locator('[data-job]').filter({ hasText: 'Orchid' }).click();
    await g
      .getByText(/技能 OR/)
      .first()
      .waitFor();
    await g.check('[data-filter=skills]');
    await press(g, 'find');
    await g.locator('[data-match]').first().waitFor();
    await shot(g, 'or-results');
    await g.locator('.match-edit > summary').click();
    await g.fill('#requirement', 'React 且 SQL 或 Go');
    await press(g, 'parse');
    await g.getByText(/包含不支持/).waitFor();
    assert.ok(await g.isDisabled('[data-action=save-job]'));
    assert.equal(await g.locator('[data-match]').count(), 0);
    g.once('dialog', (d) => d.accept());
    await g.locator('[data-job]').filter({ hasText: 'Orchid' }).click();
    if (!(await g.locator('#requirement').isVisible()))
      await g.locator('.match-edit > summary').click();
    assert.equal(await g.inputValue('#requirement'), '');
    await g.fill('#requirement', 'React 且 SQL');
    await press(g, 'parse');
    assert.equal(await g.inputValue('[data-logic]'), 'all');
    await press(g, 'save-job');
    await g.getByText('已保存草稿').waitFor();
    await g.reload();
    await g.locator('[data-job]').filter({ hasText: 'Orchid' }).click();
    await g
      .getByText(/技能 AND/)
      .first()
      .waitFor();
    await g.check('[data-filter=skills]');
    await press(g, 'find');
    await g.getByText(/没有匹配结果/).waitFor();
    await shot(g, 'and-results');
    await g.getByRole('button', { name: '清空筛选' }).click();
    await g.locator('[data-match]').first().waitFor();
    await g.evaluate(() =>
      document.dispatchEvent(new Event('visibilitychange')),
    );
    await G.enterprise('disable', { org, revision: 1 });
    await g.getByText(/企业资格或成员权限已失效/).waitFor();
    assert.equal(await g.locator('[data-match]').count(), 0);
    const E = await login('E', 390);
    assert.equal(await E.p.locator('[data-space] option').count(), 1);
    assert.deepEqual(errors, []);
  },
);
