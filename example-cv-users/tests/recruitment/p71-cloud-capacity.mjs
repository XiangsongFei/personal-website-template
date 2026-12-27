import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import { client, fit, out, section, stages } from './p51-cloud-harness.mjs';
import { taskCapacity } from '../../lib/recruitment/task-capacity.ts';
import { capacity } from '../../app/dashboard/recruitment/enterprise-workspace/model.ts';

const org = '00000000-0000-4000-8000-000000000088';
const owner = {
  org,
  name: 'Northwind Studio',
  role: 'owner',
  revision: 2,
  profile: {},
  state: 'approved',
  expires: new Date(Date.now() + 3600000).toISOString(),
};
const usage = {
  provisioned: true,
  limit: 20,
  used: 2,
  slots: 2,
  active: 1,
  expires: owner.expires,
};
test('the eight synthetic boundaries distinguish verification, monthly units, and concurrent slots', () => {
  const samples = process.env.P51_PREP
    ? JSON.parse(readFileSync(process.env.P51_PREP + '/synthetic.json', 'utf8'))
        .capacityExamples
    : [19, 20].flatMap((utcMonthUsed) =>
        [1, 2].flatMap((active) =>
          ['active', 'expired'].map((verification) => ({
            utcMonthUsed,
            active,
            verification,
            units: 20,
            slots: 2,
          })),
        ),
      );
  assert.equal(samples.length, 8);
  for (const row of samples) {
    const ledger = {
      ...usage,
      used: row.utcMonthUsed,
      active: row.active,
      limit: row.units,
      slots: row.slots,
    };
    const status = capacity(
      {
        ...owner,
        state: row.verification === 'active' ? 'approved' : 'expired',
      },
      ledger,
      false,
    );
    assert.equal(
      status,
      row.verification === 'expired'
        ? 'unverified'
        : row.utcMonthUsed === 20
          ? 'empty'
          : row.active === 2
            ? 'full'
            : 'ready',
    );
    const actions = taskCapacity(ledger, false);
    assert.equal(actions.create, row.utcMonthUsed < 20);
    assert.equal(actions.activate, row.active < 2);
    assert.equal(actions.execute, true);
  }
  for (const patch of [
    { provisioned: 'true' },
    { provisioned: false, expires: 'bad' },
    { active: -1 },
    { slots: null },
    { limit: 2.5 },
  ]) {
    assert.equal(capacity(owner, { ...usage, ...patch }, false), 'unknown');
  }
});

test('synthetic contract only: member messages contain no balance and are never an action gate', async (t) => {
  const result = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: 'tsx',
      contents: `
 import {createRoot} from 'react-dom/client';
 import {UiLocaleProvider} from './app/_components/ui-locale';
 import {MemberNotice,memberMessage} from './app/dashboard/recruitment/enterprise-workspace/capacity-panel';
 const root=createRoot(document.querySelector('main'));
 window.present=(team,summary,locale)=>{const state=memberMessage(team,summary,Date.now());
 root.render(<UiLocaleProvider key={locale} initialLocale={locale}>
 <h1>SYNTHETIC CONTRACT · 合成展示契约</h1>
 <div data-state={state}><MemberNotice state={state}/></div></UiLocaleProvider>)};
 `,
    },
    bundle: true,
    write: false,
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const browser = await chromium.launch({
    ...(process.env.RECRUITMENT_BROWSER === 'chrome' ? { channel: 'chrome' } : {}),
    args: [
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-background-networking',
    ],
  });
  t.after(() => browser.close());
  const p = await browser.newPage({ viewport: { width: 390, height: 780 } });
  const requests = [];
  p.on('request', (r) => requests.push(r.method()));
  await p.setContent('<main></main>');
  await p.addScriptTag({ content: result.outputFiles[0].text });
  for (const role of ['hr', 'admin'])
    for (const locale of ['zh', 'en']) {
      const team = { ...owner, role };
      for (const [i, patch] of [
        { status: 'available' },
        { status: 'full' },
        { status: 'exhausted' },
        { status: 'expired' },
        { status: 'unavailable' },
        { org: 'other' },
        { revision: 1 },
        { validUntil: '2001-01-01T00:00:00Z' },
        { role: 'owner' },
        { status: 'forged' },
      ].entries()) {
        const summary = {
          org,
          role,
          revision: 2,
          validUntil: owner.expires,
          status: 'available',
          ...patch,
        };
        await p.evaluate((v) => window.present(...v), [team, summary, locale]);
        await p
          .locator(
            '[data-state="' + (i < 5 ? summary.status : 'unknown') + '"]',
          )
          .waitFor();
        assert.doesNotMatch(
          await p.locator('main').innerText(),
          /Northwind|00000000|20\s*\//,
        );
        assert.equal(await p.locator('button,input').count(), 0);
        if (i === 1)
          await p.screenshot({
            path: out + '/synthetic-' + role + '-' + locale + '.png',
          });
      }
    }
  assert.deepEqual(requests, []);
});

test('expired and exhausted owner never receive a fresh spend button, nonowners never fetch a ledger', async (t) => {
  const open = await client(t);
  for (const role of ['viewer', 'admin', 'hr', 'owner']) {
    const { p, calls } = await open({
      handle: async (r, c) => {
        const payload = {
          modules: { duty: null, stages },
          organizations: [{ ...owner, role }],
          usage: { ...usage, used: 20, active: 2 },
          jobs: [],
          browse: { items: [], more: false },
        };
        if (c.op === 'taskAccess') {
          assert.ok(['admin','hr'].includes(role));
          assert.equal(c.org,owner.org);
          await r.fulfill({status:400,json:{unavailable:true}});
          return true;
        }
        if (!(c.op in payload)) return false;
        await r.fulfill({ json: payload[c.op] });
        return true;
      },
    });
    await p
      .locator(
        '[data-capacity="' +
          (role === 'owner'
            ? 'empty'
            : role === 'viewer'
              ? 'readonly'
              : 'unknown') +
          '"]',
      )
      .waitFor();
    if (role === 'owner') {
      await p.getByText(/本月额度已用完/).waitFor();
      await p.getByText(/活动名额已满/).waitFor();
    } else assert.ok(!calls.includes('usage'));
    await section(p, 'jobs');
    await fit(p, role, 320);
    if (role === 'owner')
      await p.getByText('查看和停止已有任务', { exact: true }).waitFor();
    assert.equal(await p.locator('[name=task-name]').count(), 0);
    await p.close();
  }
});
