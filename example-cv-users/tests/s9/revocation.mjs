import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import { enterpriseApp } from '../../scripts/s9/app.mjs';
import { TEST_PASSWORD } from '../auth-fixture.mjs';
import { profile } from './fixture.mjs';

const output = process.env.S9_OUTPUT ?? '.runtime/r192-timing';
mkdirSync(output, { recursive: true });
test(
  'replay immediately after revocation and sample open views at 0,5,15,30 seconds',
  { timeout: 160000 },
  async (t) => {
    const service = await enterpriseApp(39284, 30);
    let browser;
    t.after(async () => {
      try {
        await browser?.close();
      } finally {
        await service.close();
      }
    });
    browser = await chromium.launch();
    const origin = service.origin;
    async function login(tag) {
      const p = await browser.newPage({
        locale: 'zh-CN',
        viewport: { width: 1024, height: 800 },
      });
      p.setDefaultTimeout(12000);
      let scope;
      p.on('request', (req) => {
        if (req.url() === origin + '/api/talent')
          scope = req.headers()['x-workspace-draft-scope'];
      });
      await p.goto(origin + '/login');
      await p.fill(
        '[name=email]',
        'user-' + tag.toLowerCase() + '@example.invalid',
      );
      await p.fill('[name=password]', TEST_PASSWORD);
      await p.click('button[type=submit]');
      await p.waitForURL('**/dashboard');
      await p.goto(origin + '/dashboard/enterprise');
      await p.locator('[data-org]').waitFor();
      assert.ok(scope);
      async function api(data, status = 200) {
        const r = await p.request.post(origin + '/api/talent', {
          headers: { Origin: origin, 'X-Workspace-Draft-Scope': scope },
          data,
        });
        assert.equal(
          r.status(),
          status,
          tag + ' ' + (data.payload?.action ?? data.action) + ' ' + r.status(),
        );
        assert.match(r.headers()['cache-control'], /no-store/);
        const result = await r.json();
        if (status !== 200) assert.deepEqual(result, { error: 'unavailable' });
        return result;
      }
      const action = (action, args = {}, status) =>
        api(
          {
            action: 'enterprise',
            payload: {
              action,
              ...args,
              ...(['home', 'activity'].includes(action)
                ? {}
                : { request: randomUUID() }),
            },
          },
          status,
        );
      return { p, api, action, tag };
    }
    const A = await login('A'),
      B = await login('B'),
      C = await login('C'),
      D = await login('D'),
      G = await login('G'),
      R = await login('R');
    const { site } = await A.api({ action: 'read' });
    const edit = (action, revision, fields) =>
      A.api({ action, revision, request: randomUUID(), site, ...fields });
    const marker = 'AtlasCurrent';
    await edit('save', 0, {
      draft: {
        values: { name: marker, roles: 'Frontend' },
        show: ['name', 'roles'],
        sources: {},
      },
    });
    await edit('confirm', 1, { agree: true, search: true, contact: true });
    const { org } = await B.action('create', { profile });
    await B.action('submit', { org, revision: 1 });
    await R.action('approve', { org, revision: 2 });
    const g = (await G.action('home')).orgs[0].id;
    await B.action('invite', { org, tag: 'C', role: 'HR' });
    const invitation = (await C.action('home')).incoming[0];
    await C.action('membersReply', {
      org,
      id: invitation.id,
      decision: 'ACCEPTED',
    });
    const find = (org) => ({
      action: 'search',
      org,
      page: 0,
      filters: { q: marker },
    });
    const hit = (await D.api(find(g))).items[0];
    assert.equal(hit.fields.name, marker);
    const ref = { id: hit.id, revision: hit.revision };
    await D.action('saveTalent', { org: g, ...ref });
    await D.action('saveTalent', { org: g, ...ref }, 409);
    await D.action('unsave', { org: g, ...ref });
    assert.equal(
      (await D.action('activity', { org: g, page: 0 })).saved.length,
      0,
    );
    await C.action('intent', { org, ...ref });
    await C.action('intent', { org, ...ref }, 423);
    const proposal = (await A.action('home')).requests[0];
    await A.action('respond', { org, id: proposal.id, decision: 'DECLINED' });
    await C.action('intent', { org, ...ref }, 429);
    const view = async ({ p }, org) => {
      await p.reload();
      await p.selectOption('[data-org]', org);
      await p.click('[data-panel=search]');
      await p.locator('[data-detail]').first().waitFor();
      await p.fill('[name=q]', marker);
      await p.click('.s8-search [type=submit]');
      await p.getByText('本页 1 · 已是末页').waitFor();
      await p.click('[data-detail]');
      await p.getByRole('heading', { name: '授权详情' }).waitFor();
      await p.getByText(marker, { exact: true }).waitFor();
    };
    await Promise.all([view(D, g), view(C, org), view(G, g)]);
    const actors = [D, C, G];
    const visible = async () =>
      Promise.all(
        actors.map(({ p }) => p.getByText(marker, { exact: true }).isVisible()),
      );
    assert.deepEqual(await visible(), [true, true, true]);
    const stamp = performance.now();
    const mutations = await Promise.all(
      [
        G.action('remove', { org: g, tag: 'D' }),
        B.action('disable', { org, revision: 3 }),
        edit('pause', 2, {}),
      ].map((x) => x.then(() => performance.now() - stamp)),
    );
    const start = performance.now();
    const observe = async (seconds) => {
      await new Promise((resolve) =>
        setTimeout(
          resolve,
          Math.max(0, start + seconds * 1000 - performance.now()),
        ),
      );
      const elapsed = Math.round(performance.now() - start);
      const shown = await visible();
      console.log('UI', JSON.stringify({ seconds, elapsed, visible: shown }));
      if (seconds >= 15) assert.deepEqual(shown, [false, false, false]);
      if ([0, 30].includes(seconds))
        await Promise.all(
          actors.map(({ p, tag }) =>
            p.screenshot({ path: output + '/' + tag + '-' + seconds + '.png' }),
          ),
        );
    };
    console.log('commit acknowledgements ms', mutations.map(Math.round));
    const old = (org) => ({ action: 'detail', org, id: hit.id });
    const sampling = Promise.all([0, 5, 15, 30].map(observe));
    await Promise.all([
      D.api(old(g), 403),
      C.api(old(org), 403),
      G.api(old(g)).then((v) => assert.equal(v, null)),
      D.action('saveTalent', { org: g, ...ref }, 403),
      C.action('intent', { org, ...ref }, 403),
      C.action('activity', { org, page: 0 }, 403),
      B.api(find(org), 403),
    ]);
    console.log(
      'server replay completed ms',
      Math.round(performance.now() - start),
    );
    await sampling;
  },
);
