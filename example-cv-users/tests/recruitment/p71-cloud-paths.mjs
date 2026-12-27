import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import {
  client,
  fit,
  press,
  section,
  out,
  stages,
} from './p51-cloud-harness.mjs';
const before = process.env.P71_BASELINE === '1';
const expiry = new Date(Date.now() + 86400000).toISOString();
const team = {
  org: '00000000-0000-4000-8000-000000000071',
  role: 'owner',
  revision: 3,
  name: '松叶设计 · Pine Design',
  state: 'approved',
  expires: expiry,
  profile: { city: '杭州' },
};
const fixtures = {
  modules: { duty: null, stages },
  organizations: [team],
  usage: {
    provisioned: true,
    limit: 20,
    used: 2,
    active: 1,
    slots: 2,
    expires: expiry,
  },
  jobs: [],
  browse: { items: [], more: false },
  members: { sent: [], applications: [], members: [] },
  sent: { items: [], more: false },
  teamInbox: { invites: [], applications: [], window: null },
};
test(
  'first-use navigation reaches the same destinations without extra writes',
  { timeout: 120000 },
  async (t) => {
    const open = await client(t),
      log = [];
    for (const locale of ['zh', 'en'])
      for (const width of [320, 390, 768, 1440, 1920]) {
        const { p, calls, load } = await open({
          locale,
          width,
          handle: async (r, c) => {
            if (!(c.op in fixtures)) return false;
            await r.fulfill({ json: fixtures[c.op] });
            return true;
          },
        });
        for (const [path, target] of [
          ['newJob', '[name=title]'],
          ['members', '[name=invite-reference]'],
          ['find', '[name=keyword]'],
          ['sent', 'article,section h2'],
          ['join', 'section input[maxlength="36"]'],
        ]) {
          if (path !== 'newJob') await load();
          await p.locator('.enterprise-summary').waitFor();
          await p.getByText(/本月剩余|Remaining this month/).waitFor();
          await fit(p, 'home', width);
          if (path === 'newJob')
            await p.screenshot({
              path: out + '/home-' + locale + width + '.png',
            });
          await p.evaluate(() => {
            window.steps = 0;
            document.addEventListener(
              'click',
              (e) => {
                if (e.target.closest('button,a')) window.steps++;
              },
              true,
            );
            document.addEventListener(
              'change',
              (e) => {
                if (e.target.matches('[data-team]')) window.steps++;
              },
              true,
            );
          });
          const start = calls.length;
          if (path === 'find' || path === 'sent')
            await section(p, path === 'find' ? 'people' : 'history');
          else if (path === 'join') {
            await p.selectOption('[data-team]', before ? '' : 'join');
            if (before)
              await press(
                p,
                locale === 'zh' ? '加入企业' : 'Join organization',
              );
          } else if (before) {
            await section(p, path === 'newJob' ? 'jobs' : 'team');
            await press(
              p,
              path === 'newJob'
                ? locale === 'zh'
                  ? '新建岗位'
                  : 'New job'
                : locale === 'zh'
                  ? '成员与申请'
                  : 'Members and requests',
            );
          } else
            await p.locator('[data-shortcut="' + path + '"]').press('Enter');
          await p.locator(target).first().waitFor();
          if (path === 'sent')
            await p.getByText(/暂无记录|No history/).waitFor();
          await fit(p, path, width);
          const steps = await p.evaluate(() => window.steps);
          assert.equal(
            steps,
            before && !['sent', 'find'].includes(path) ? 2 : 1,
          );
          log.push({ locale, width, path, steps, readOps: calls.slice(start) });
          if (!before && path === 'newJob')
            assert.ok(!calls.slice(start).includes('browse'));
        }
        await p.close();
      }
    assert.equal(log.length, 50);
    writeFileSync(out + '/steps.json', JSON.stringify(log, null, 2));
  },
);
