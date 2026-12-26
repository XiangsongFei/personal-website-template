import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import { mkdirSync } from 'node:fs';
import { agentApp } from '../../scripts/s12/service.mjs';
import { login, layout } from './client.mjs';
const out = process.env.AGENT_OUTPUT ?? '.runtime/agent';
mkdirSync(out, { recursive: true });
test(
  'private opt-in through JD and manual invitation to report and cancellation',
  { timeout: 190000 },
  async (t) => {
    const service = await agentApp(42181, 30),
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
    const A = await login(browser, origin, 'A', 390),
      D = await login(browser, origin, 'D', 1024),
      E = await login(browser, origin, 'E', 390);
    const { p: a } = A,
      { p: d } = D;
    const org = (await D.enterprise('home')).orgs[0].id;
    await E.p.goto(origin + '/dashboard/agent');
    await E.p.locator('[data-team]').waitFor();
    assert.equal(await E.p.locator('[data-team] option').count(), 1);
    await a.goto(origin + '/dashboard/talent');
    await a.fill('#s8-roles', 'Frontend');
    await a.check('[data-show=roles]');
    await a.click('[data-step="1"]');
    await a.fill('#s8-skills', 'SQL');
    await a.check('[data-show=skills]');
    await a.fill('#s8-name', 'NotShared');
    await a.tap('[data-action=save]');
    await a.locator('[data-state=DRAFT]').waitFor();
    await a.tap('[data-action=preview]');
    await a.check('[name=search][value=yes]');
    await a.check('[name=contact][value=yes]');
    await a.check('#s8-agree');
    await a.tap('[data-action=confirm]');
    await a.locator('[data-state=ACTIVE]').waitFor();
    await d.goto(origin + '/dashboard/matching?org=' + org);
    await d.fill('[name=job-name]', 'Demo');
    await d.fill('#requirement', 'React 或 SQL');
    await d.press('[data-action=parse]', 'Enter');
    assert.equal(await d.inputValue('[data-logic]'), 'any');
    await d.click('[data-action=save-job]');
    await d.getByText('已保存草稿').waitFor();
    const job = await d
      .locator('[data-job][aria-pressed=true]')
      .getAttribute('data-job');
    await d.goto(origin + '/dashboard/agent');
    await d.selectOption('[data-team]', org);
    await d.selectOption('[name=job]', job);
    await d.fill('[name=goal]', 'Studio tools');
    await d.click('[data-create]');
    await d.locator('[data-status=DRAFT]').waitFor();
    assert.match(await d.inputValue('[name=jd]'), /React 或 SQL/);
    await d.fill('[name=jd]', 'Work on our studio tools with React or SQL.');
    const unsaved = await d.inputValue('[name=jd]');
    for (const interruption of ['hidden', 'offline']) {
      if (interruption === 'offline') await d.context().setOffline(true);
      else
        await d.evaluate(() => {
          Object.defineProperty(document, 'hidden', {
            configurable: true,
            value: true,
          });
          document.dispatchEvent(new Event('visibilitychange'));
        });
      await d.locator('[name=jd]').waitFor({ state: 'hidden' });
      assert.equal(await d.locator('[data-profile]').count(), 0);
      if (interruption === 'offline') await d.context().setOffline(false);
      else
        await d.evaluate(() => {
          delete document.hidden;
          document.dispatchEvent(new Event('visibilitychange'));
        });
      await d.locator('[data-team]').waitFor();
      assert.equal(await d.inputValue('[name=jd]'), unsaved);
      assert.equal(await d.isChecked('[name=jdApproval]'), false);
    }
    await d.click('[data-edit]');
    await d.getByText(/待确认 · v2/).waitFor();
    assert.ok(await d.isDisabled('[data-activate]'));
    await d.check('[name=jdApproval]');
    await d.click('[data-activate]');
    await d.locator('[data-status=ACTIVE]').waitFor();
    await d.click('[data-pause]');
    await d.locator('[data-status=PAUSED]').waitFor();
    assert.equal(await d.locator('[data-profile]').count(), 0);
    await d.click('[data-resume]');
    await d.locator('[data-status=ACTIVE]').waitFor();
    await d
      .locator('.recruiting .s8-check')
      .filter({ hasText: 'OR' })
      .locator('input')
      .check();
    await d.locator('[data-inspect]').first().click();
    await d.fill('[name=copy]', 'Please review the sample opportunity.');
    await d.click('[data-prepare]');
    await d.locator('[data-execute]').waitFor();
    assert.ok(await d.isDisabled('[data-execute]'));
    assert.equal(await db.sql('SELECT count(*) FROM hr.intents'), '0');
    assert.ok(!(await d.locator('body').innerText()).includes('NotShared'));
    await layout(d, out, 'review');
    await d.getByText('English', { exact: true }).click();
    await d.getByText('Final human confirmation').waitFor();
    let dropped = false;
    await d.route('**/api/talent', async (route) => {
      if (
        !dropped &&
        route.request().postDataJSON().payload?.op === 'execute'
      ) {
        dropped = true;
        const response = await route.fetch();
        assert.equal(response.status(), 200);
        return route.abort('connectionfailed');
      }
      return route.fallback();
    });
    await d.check('[name=human]');
    await d.click('[data-execute]');
    await d.click('[data-retry]');
    await d.getByText('Confirmed', { exact: true }).waitFor();
    assert.equal(await db.sql('SELECT count(*) FROM hr.intents'), '1');
    assert.ok(dropped);
    await a.goto(origin + '/dashboard/notifications');
    await a.tap('[data-do=ACCEPTED]');
    await a.locator('[data-state=ACCEPTED]').waitFor();
    await d.locator('[data-count=ACCEPTED]').waitFor();
    await d.screenshot({ path: out + '/progress.png', fullPage: true });
    await Promise.all([a, d, E.p].map((p) => p.goto('about:blank')));
    await service.restart();
    await d.goto(origin + '/dashboard/agent');
    await d.selectOption('[data-team]', org);
    await d.click('[data-task]');
    await d.locator('[data-count=ACCEPTED]').waitFor();
    d.once('dialog', (dialog) => dialog.accept());
    await d.click('[data-cancel]');
    await d.locator('[data-status=CANCELLED]').waitFor();
    for (const account of [A, D, E]) assert.deepEqual(account.errors, []);
  },
);
