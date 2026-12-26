import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import { mkdirSync } from 'node:fs';
import { platformApp } from '../../scripts/s13/service.mjs';
import { login, layout } from '../s12/client.mjs';
import { profile } from '../s9/fixture.mjs';
const out = process.env.PLATFORM_OUTPUT ?? '.runtime/platform';
mkdirSync(out, { recursive: true });
const click = (p, op) =>
  p
    .locator('[data-op="' + op + '"]')
    .first()
    .click();
const confirm = async (p, op) => {
  p.once('dialog', (dialog) => dialog.accept());
  await click(p, op);
};
test(
  'integrated S8 through S13: human review, plan and contact lifecycle across nine identities',
  { timeout: 300000 },
  async (t) => {
    const service = await platformApp(43181, 30),
      { origin, db } = service;
    let browser;
    t.after(async () => {
      try {
        await browser?.close();
      } finally {
        await service.close();
      }
    });
    browser = await chromium.launch();
    console.log(browser.version());
    const portal = origin + '/dashboard/platform',
      assistant = origin + '/dashboard/agent';
    const clients = [];
    async function account(tag, width = 1440) {
      const x = await login(browser, origin, tag, width);
      clients.push(x);
      return x;
    }
    const A = await account('A', 390),
      B = await account('B', 1440),
      R = await account('R', 1024);
    const { p: a } = A,
      { p: b } = B,
      { p: r } = R;
    await a.locator('a[href="/dashboard/platform"]').click();
    await a.locator('[data-plan=free]').waitFor();
    assert.equal(await a.locator('[data-plan=free]').innerText(), '免费');
    await a.getByRole('button', { name: 'English' }).click();
    await a
      .getByRole('heading', { name: 'Plans and support', exact: true })
      .waitFor();
    assert.equal(await a.locator('[data-plan=free]').innerText(), 'Free');
    await a.getByRole('button', { name: '中文' }).click();
    await a.getByRole('heading', { name: '套餐与服务', exact: true }).waitFor();
    await layout(a, out, 'plans');
    await a.setViewportSize({ width: 390, height: 860 });
    await click(a, 'practice');
    await a.locator('[data-usage="1"]').waitFor();
    assert.equal(await a.locator('[data-tab=desk]').count(), 0);
    await A.command('platform', { op: 'desk' }, 403);
    await a.click('[data-tab=cases]');
    await a.fill('[name=details]', 'Synthetic duplicate request');
    await click(a, 'report');
    await a.locator('[data-case=OPEN]').waitFor();
    await a.goto(origin + '/dashboard/talent');
    await a.fill('#s8-roles', 'Frontend');
    await a.check('[data-show=roles]');
    await a.click('[data-step="1"]');
    await a.fill('#s8-skills', 'SQL');
    await a.check('[data-show=skills]');
    await a.fill('#s8-summary', 'PRIVATE_ONLY');
    await a.tap('[data-action=save]');
    await a.locator('[data-state=DRAFT]').waitFor();
    await a.tap('[data-action=preview]');
    await a.check('[name=search][value=yes]');
    await a.check('[name=contact][value=yes]');
    await a.check('#s8-agree');
    await a.tap('[data-action=confirm]');
    await a.locator('[data-state=ACTIVE]').waitFor();
    console.log('candidate and complaint');
    const { org } = await B.enterprise('create', { profile });
    await B.enterprise('submit', { org, revision: 1 });
    await B.enterprise('approve', { org, revision: 2 }, 403);
    await r.goto(portal);
    await r.getByText('进入独立认证审核队列').click();
    await click(r, 'approve');
    await r.locator('[data-ticket=review]').waitFor({ state: 'detached' });
    await b.goto(portal);
    await b.selectOption('[data-plan-scope]', org);
    await b.locator('[data-tier=enterprise]').waitFor();
    await b.screencast.start({
      path: out + '/simulation.webm',
      size: { width: 1440, height: 900 },
    });
    b.once('dialog', (d) => d.accept());
    await b.locator('[data-tier=enterprise] [data-op=order]').click();
    await b.locator('[data-order=PENDING]').waitFor();
    await confirm(b, 'pay');
    await b.locator('[data-plan=enterprise]').waitFor();
    await confirm(b, 'end');
    await b.locator('[data-op=resume]').waitFor();
    await confirm(b, 'resume');
    await b.locator('[data-op=end]').waitFor();
    await b.screencast.stop();
    console.log('payment');
    const C = await account('C', 768),
      D = await account('D', 1024),
      E = await account('E', 390),
      F = await account('F', 390),
      V = await account('H');
    const { p: c } = C;
    await F.p.goto(portal);
    await F.p.getByText(/当前账户没有此操作权限/).waitFor();
    await E.p.goto(assistant);
    await E.p.locator('[data-team]').waitFor();
    assert.equal(await E.p.locator('[data-team] option').count(), 1);
    await D.command('platform', { op: 'summary', org }, 403);
    for (const [who, role] of [
      [C, 'HR'],
      [V, 'VIEWER'],
    ]) {
      await B.enterprise('invite', { org, role, tag: who.tag });
      const invite = (await who.enterprise('home')).incoming[0];
      await who.enterprise('membersReply', {
        org,
        id: invite.id,
        decision: 'ACCEPTED',
      });
    }
    await V.command('agent', { op: 'list', org }, 403);
    await V.p.goto(assistant);
    await V.p.locator('[data-team]').waitFor();
    assert.equal(await V.p.locator('[data-team] option').count(), 1);
    await c.goto(origin + '/dashboard/matching?org=' + org);
    await c.fill('#requirement', 'React or SQL');
    await c.press('[data-action=parse]', 'Enter');
    assert.equal(await c.inputValue('[data-logic]'), 'any');
    await c.fill('[name=job-name]', 'Orbit');
    await c.click('[data-action=save-job]');
    await c.getByText('已保存草稿').waitFor();
    const job = await c
      .locator('[data-job][aria-pressed=true]')
      .getAttribute('data-job');
    await c.goto(assistant);
    await c.selectOption('[data-team]', org);
    await c.selectOption('[name=job]', job);
    await c.fill('[name=goal]', 'Orbit');
    await c.click('[data-create]');
    await c.locator('[data-status=DRAFT]').waitFor();
    await c.check('[name=jdApproval]');
    await c.click('[data-activate]');
    await c.locator('[data-status=ACTIVE]').waitFor();
    await c
      .locator('.recruiting .s8-check')
      .filter({ hasText: 'OR' })
      .locator('input')
      .check();
    await c.locator('[data-inspect]').first().click();
    await c.locator('[data-prepare]').waitFor();
    assert.ok(!(await c.locator('body').innerText()).includes('PRIVATE_ONLY'));
    await c.click('[data-prepare]');
    await c.locator('[data-execute]').waitFor();
    assert.ok(await c.isDisabled('[data-execute]'));
    assert.equal(await db.sql('SELECT count(*) FROM hr.intents'), '0');
    const parallel = await c.context().newPage();
    await parallel.goto(assistant);
    await parallel.selectOption('[data-team]', org);
    await parallel.locator('[data-task]').first().click();
    await parallel.locator('[data-execute]').waitFor();
    await c.check('[name=human]');
    await parallel.check('[name=human]');
    const sent = [];
    for (const tab of [c, parallel])
      tab.on('response', (res) => {
        if (
          res.url() === origin + '/api/talent' &&
          res.request().postDataJSON()?.payload?.op === 'execute'
        )
          sent.push(res.status());
      });
    await Promise.all([parallel, c].map((tab) => tab.click('[data-execute]')));
    await parallel.locator('[data-count=PENDING]').waitFor();
    assert.deepEqual(sent.sort(), [200, 409]);
    assert.equal(await db.sql('SELECT count(*) FROM hr.intents'), '1');
    assert.equal(
      await db.sql(
        "SELECT count(*) FROM platform.usage WHERE operation='execute'",
      ),
      '1',
    );
    await parallel.close();
    await c.locator('[data-count=PENDING]').waitFor();
    await a.goto(origin + '/dashboard/notifications');
    await a.tap('[data-do=ACCEPTED]');
    await a.locator('[data-state=ACCEPTED]').waitFor();
    await c.locator('[data-count=ACCEPTED]').waitFor();
    console.log('human approval and accepted response');
    await b.locator('[data-usage="2"]').waitFor();
    const summary = await B.command('platform', { op: 'summary', org });
    const payment = summary.orders[0];
    await C.command(
      'platform',
      {
        op: 'refund',
        request: crypto.randomUUID(),
        id: payment.id,
        org,
        human: true,
      },
      403,
    );
    await confirm(b, 'refund');
    await b.locator('[data-order=REFUNDED]').waitFor();
    await b.locator('[data-plan=free]').waitFor();
    const O = await account('O', 1440),
      { p: o } = O;
    await O.enterprise('approve', { org, revision: 3 }, 403);
    await o.goto(portal);
    await o.click('[data-tab=desk]');
    await o.locator('[data-metric=refunds]').waitFor();
    await layout(o, out, 'operations');
    await o.getByRole('button', { name: 'English' }).click();
    await o.getByText('Platform operations', { exact: true }).waitFor();
    await o.screenshot({ path: out + '/en.png', fullPage: true });
    await o.fill('[name=response]', 'Reviewed locally');
    assert.ok(await o.isDisabled('[data-op=RESOLVED]'));
    await o.selectOption('[data-reason=RESOLVED]', 'CASE');
    await confirm(o, 'RESOLVED');
    await o.getByText('Reviewed locally', { exact: true }).waitFor();
    await a.goto(portal);
    await a.click('[data-tab=cases]');
    await a.locator('[data-case=RESOLVED]').waitFor();
    await a.getByText('Reviewed locally').waitFor();
    await b.goto(portal);
    await b.click('[data-tab=cases]');
    assert.equal(await b.getByText('Reviewed locally').count(), 0);
    console.log('moderated');
    o.once('dialog', (d) => d.accept());
    await o.selectOption('[data-user=C] [data-reason=freeze]', 'SAFETY');
    await o.locator('[data-user=C] [data-op=freeze]').click();
    await o.locator('[data-user=C] [data-op=restore]').waitFor();
    await C.command('agent', { op: 'list', org }, 403);
    o.once('dialog', (d) => d.accept());
    await o.selectOption('[data-user=C] [data-reason=restore]', 'SAFETY');
    await o.locator('[data-user=C] [data-op=restore]').click();
    await o.locator('[data-user=C] [data-op=freeze]').waitFor();
    await o.locator('#ops-history summary').click();
    await o.locator('[data-history=restore]').waitFor();
    assert.ok(
      !(await o.locator('#ops-history').innerText()).includes(
        'Reviewed locally',
      ),
    );
    await B.enterprise('remove', { org, tag: 'C' });
    await C.command('agent', { op: 'list', org }, 403);
    await Promise.all(clients.map(({ p }) => p.goto('about:blank')));
    await service.restart();
    await b.goto(portal);
    await b.selectOption('[data-plan-scope]', org);
    await b.locator('[data-order=REFUNDED]').waitFor();
    await b.context().setOffline(true);
    await b
      .getByText(/网络或服务异常/)
      .first()
      .waitFor();
    await b.context().setOffline(false);
    await b.locator('[data-plan]').waitFor();
    for (const client of clients) assert.deepEqual(client.errors, []);
  },
);
