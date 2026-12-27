import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync } from 'node:fs';
import { client, out, stages, fit } from './p51-cloud-harness.mjs';
import {
  capacity,
  canOpen,
} from '../../app/dashboard/recruitment/enterprise-workspace/model.ts';
const source = process.env.P51_PREP;
const ids = [
  'new-person',
  'profile',
  'active',
  'applicant',
  'pending',
  'rejected',
  'verified',
  'admin',
  'hr',
  'hr-b',
  'viewer',
  'revoked',
  'disabled',
  'review',
  'operations',
];
const fixture = source
  ? JSON.parse(readFileSync(source + '/synthetic.json', 'utf8'))
  : null;
const key = (n) => '00000000-0000-4000-a000-' + String(n).padStart(12, '0');
const team = (props = {}) => ({
  org: key(1),
  name: '青杉 · Linden Studio',
  state: 'approved',
  role: 'owner',
  revision: 3,
  profile: { city: '杭州' },
  expires: new Date(Date.now() + 3600000).toISOString(),
  ...props,
});
const usage = {
  provisioned: true,
  used: 3,
  limit: 20,
  slots: 2,
  active: 1,
  expires: new Date(Date.now() + 3600000).toISOString(),
};
function data(id) {
  const rows = ['new-person', 'profile', 'active', 'applicant'].includes(id)
    ? []
    : [team()];
  if (id === 'hr-b')
    rows.splice(
      0,
      1,
      team({ org: key(2), role: 'hr', name: 'Northwind B' }),
      team({ role: 'hr' }),
    );
  if (id === 'revoked') rows[0].role = 'hr';
  if (['admin', 'hr', 'viewer'].includes(id)) rows[0].role = id;
  if (['disabled', 'pending', 'rejected'].includes(id))
    Object.assign(rows[0], {
      state: id,
      reason: id === 'rejected' ? 'Check the organization name' : null,
    });
  return {
    duty: ['review', 'operations'].includes(id) ? id : null,
    rows,
    usage:
      id === 'verified'
        ? { ...usage, provisioned: false, expires: null }
        : usage,
  };
}
function handler(s) {
  // Remember the roles actually served. A read can already be in transit
  // when the next organization refresh removes a member or downgrades HR.
  const served = new Map();
  return async (r, c) => {
    const json = async (value) => {
      await r.fulfill({ json: value });
      return true;
    };
    switch (c.op) {
      case 'modules':
        return json({ duty: s.duty, stages });
      case 'organizations':
        for (const team of s.rows) {
          if (['hr','admin'].includes(team.role)) served.set(team.org, {...team});
        }
        return json(s.rows);
      case 'usage':
        assert.equal(s.rows.find((x) => x.org === c.org)?.role, 'owner');
        return json(s.usage);
      case 'taskAccess': {
        // Simulate the previous router, which has no member projection.
        const member = served.get(c.org);
        assert.ok(['admin','hr'].includes(member?.role));
        assert.equal(c.revision, member.revision);
        const current = s.rows.find(o => o.org === c.org);
        if (!current || current.role !== member.role || current.revision !== c.revision || s.duty) {
          await r.fulfill({ status: 403, json: {unavailable:true} });
          return true;
        }
        await r.fulfill({ status: 400, json: { unavailable: true } });
        return true;
      }
      case 'teamInbox':
        return json({ applications: [], invites: [], window: null });
      case 'members':
        return json({ members: [], sent: [], applications: [] });
      case 'jobs':
      case 'tasks':
        return json([]);
      case 'browse':
      case 'sent':
        return json({ items: [], more: false });
      default:
        return false;
    }
  };
}
test(
  '150 enterprise views across the prepared personas, both languages and five widths',
  { timeout: 160000 },
  async (t) => {
    const open = await client(t);
    const widths = [320, 390, 768, 1440, 1920],
      records = [];
    const rows = source
      ? readFileSync(source + '/acceptance.csv', 'utf8')
          .trim()
          .split(/\r?\n/)
          .slice(1)
      : null;
    if (rows) {
      assert.equal(rows.length, 150);
      assert.deepEqual(
        fixture.personas.map((x) => x[0]),
        ids,
      );
    }
    for (const id of ids)
      for (const locale of ['zh', 'en']) {
        const state = data(id);
        const { p, calls } = await open({ handle: handler(state), locale });
        await p.waitForSelector(
          locale === 'en' ? 'html[lang=en]' : 'html[lang=zh-CN]',
        );
        const denied = !!state.duty,
          entry = !state.rows.length;
        await p
          .locator(
            denied
              ? '[role=alert]'
              : entry
                ? '.enterprise-entry'
                : '.enterprise-summary',
          )
          .waitFor();
        if (id === 'revoked') {
          state.rows = [];
          await p.evaluate(() => window.dispatchEvent(new Event('online')));
          await p.locator('[role=alert]').waitFor();
          assert.equal(await p.locator('[data-section]').count(), 0);
          assert.doesNotMatch(await p.locator('main').innerText(), /Linden/);
        }
        if (id === 'verified')
          await p.getByText(/尚无核准额度|No allocation yet/).waitFor();
        if (denied) assert.ok(!calls.includes('organizations'));
        if (!['hr','admin','hr-b','revoked'].includes(id))
          assert.ok(!calls.includes('taskAccess'));
        if (!['pending', 'disabled', 'rejected', 'verified'].includes(id))
          assert.ok(!calls.includes('usage'));
        if (
          [
            'pending',
            'rejected',
            'disabled',
            'review',
            'operations',
            'viewer',
          ].includes(id)
        )
          assert.equal(await p.locator('[data-section=history]').count(), 0);
        assert.equal(
          await p
            .locator(
              '.staff-console,[data-ticket],[data-action=approve],[name=accepting]',
            )
            .count(),
          0,
        );
        await p.evaluate(() => {
          window.clicks = 0;
          document.addEventListener('click', () => window.clicks++, true);
        });
        for (const width of widths) {
          await p.evaluate(() =>
            window.scrollTo({ top: 0, behavior: 'instant' }),
          );
          if (rows)
            assert.ok(
              rows.some(
                (row) =>
                  row.startsWith(id + ',') &&
                  row.includes(',' + locale + ',' + width + ','),
              ),
            );
          await fit(p, id + ' ' + locale, width);
          const file = id + '-' + locale + '-' + width + '.png';
          if ([390, 768, 1440].includes(width))
            await p.screenshot({ path: out + '/' + file });
          const back = p.locator('a[href="/dashboard?personal=1"]');
          await back.focus();
          assert.ok(await back.evaluate((el) => el === document.activeElement));
          const snapshot = await p.evaluate(() => {
            const rects = [
              ...document.querySelectorAll('button.s8-primary'),
            ].filter((b) => b.getBoundingClientRect().height);
            return {
              primary: rects.length,
              visible: rects.every(
                (el) => el.getBoundingClientRect().bottom <= innerHeight,
              ),
            };
          });
          assert.ok(snapshot.primary <= 1 && snapshot.visible, id + width);
          const before = await p.evaluate(() => window.clicks);
          let destination = 'status';
          if (snapshot.primary) {
            const control = p.locator('button.s8-primary:visible');
            await control.press('Enter');
            const isForm = entry || id === 'rejected';
            if (isForm) {
              destination = entry ? 'create' : 'edit';
              await p.locator('[name=org]').waitFor();
            } else {
              destination = id === 'viewer' ? 'people' : 'jobs';
              await p
                .locator(
                  '[data-section="' + destination + '"][aria-pressed="true"]',
                )
                .waitFor();
              if (id === 'viewer') {
                await p.locator('[name=keyword]').waitFor();
                assert.equal(
                  await p.locator('[name=title],[name=task-name]').count(),
                  0,
                );
              }
            }
            await fit(p, 'after ' + id + ' ' + locale, width);
          }
          const clicks = (await p.evaluate(() => window.clicks)) - before;
          assert.equal(clicks, snapshot.primary);
          if (snapshot.primary) {
            if (entry)
              await p
                .getByRole('button', {
                  name: locale === 'zh' ? '重新选择' : 'Choose another option',
                  exact: true,
                })
                .click();
            else await p.locator('[data-section=home]').click();
            await p.locator('button.s8-primary').waitFor();
          }
          records.push({
            destination,
            clicks,
            id,
            locale,
            width,
            first: 'PASS',
            keyboard: 'PASS',
            route: await back.getAttribute('href'),
            shot: [390, 768, 1440].includes(width) ? file : null,
          });
        }
        await p.locator('a[href="/dashboard?personal=1"]').press('Enter');
        await p.waitForURL('**/dashboard?personal=1');
        await p.close();
      }
    assert.equal(records.length, 150);
    writeFileSync(out + '/matrix.json', JSON.stringify(records, null, 2));
  },
);
test('role and quota examples use actual limits without deriving entitlement from certification', () => {
  const cases =
    fixture?.capacityExamples ??
    [19, 20].flatMap((utcMonthUsed) =>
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
  assert.equal(cases.length, 8);
  for (const c of cases) {
    const group = team({
      state: c.verification === 'active' ? 'approved' : 'expired',
    });
    const actual = capacity(
      group,
      {
        ...usage,
        limit: c.units,
        slots: c.slots,
        used: c.utcMonthUsed,
        active: c.active,
      },
      false,
    );
    assert.equal(
      actual,
      c.verification === 'expired'
        ? 'unverified'
        : c.utcMonthUsed === 20
          ? 'empty'
          : c.active === 2
            ? 'full'
            : 'ready',
    );
  }
  assert.equal(capacity(team(), usage, true), 'expired');
  assert.equal(capacity(team({ role: 'hr' }), usage, false), 'unknown');
  assert.equal(canOpen('members', team({ role: 'hr' }), stages), false);
  assert.equal(canOpen('jobs', team({ state: 'pending' }), stages), false);
  assert.equal(canOpen('history', team({ role: 'viewer' }), stages), false);
});

test('closed stage, staff duty, session switch and live role loss fail closed', async (t) => {
  const open = await client(t);
  const state = data('hr');
  const closed = await open({ handle: handler(state), enabled: [8, 10] });
  await closed.p.getByRole('alert').waitFor();
  assert.deepEqual(closed.calls, []);
  const { p, calls } = await open({ handle: handler(state) });
  await p.locator('.enterprise-summary').waitFor();
  assert.equal(await p.locator('[data-section=history]').count(), 1);
  state.rows[0].role = 'viewer';
  await p.evaluate(() => window.dispatchEvent(new Event('focus')));
  await p
    .locator('[data-section=history]')
    .waitFor({ state: 'detached', timeout: 1800 });
  assert.ok(!calls.includes('usage'));
  await p.getByRole('status').filter({ hasText: '权限已变化' }).waitFor({ timeout: 1800 });
  assert.equal(await p.locator('[data-section=history]').count(), 0);
  state.duty = 'review';
  await p.evaluate(() => window.dispatchEvent(new Event('focus')));
  await p.getByRole('alert').waitFor({ timeout: 1800 });
  assert.equal(await p.locator('.enterprise-summary').count(), 0);
  assert.equal(await p.getByText(/权限已变化/).count(), 0);
  await p.evaluate(() => {
    const b = new BroadcastChannel('ecv-workspace-session');
    b.postMessage({ type: 'changed', source: 'synthetic-tab' });
    b.close();
  });
  await p.getByText(/账号已变更/).waitFor();
  assert.equal(await p.locator('[data-team]').count(), 0);
});

test('offline interruption keeps local form state; retries are deliberate and receipt-only', async (t) => {
  const open = await client(t),
    state = data('applicant');
  const fallback = handler(state);
  let writes = 0,
    reference;
  const { p } = await open({
    handle: async (r, c) => {
      if (c.op === 'createOrg') {
        writes++;
        reference = c.request;
        await r.abort('connectionfailed');
        return true;
      }
      if (c.op === 'receipt') {
        assert.equal(c.request, reference);
        state.rows = [team({ state: 'draft', name: 'Temporary team' })];
        await r.fulfill({ json: { recorded: true, operation: 'createOrg' } });
        return true;
      }
      return fallback(r, c);
    },
  });
  await p.getByRole('button', { name: '创建企业', exact: true }).click();
  await p.fill('[name=org]', 'Temporary team');
  await p.context().setOffline(true);
  await p.getByRole('alert').first().waitFor();
  assert.equal(await p.locator('input:visible').count(), 0);
  await p.context().setOffline(false);
  await p.locator('[name=org]').waitFor();
  assert.equal(await p.inputValue('[name=org]'), 'Temporary team');
  await p.getByRole('button', { name: '保存草稿' }).evaluate((el) => {
    el.click();
    el.click();
  });
  await p.getByRole('button', { name: '核对回执' }).waitFor();
  assert.equal(writes, 1);
  await p.getByRole('button', { name: '核对回执' }).press('Enter');
  await p.getByText(/已找到原操作记录/).waitFor();
  assert.equal(writes, 1);
});

test('expired certification and unconfirmed capacity cannot unlock restricted operations', async (t) => {
  const open = await client(t),
    state = data('verified');
  state.rows[0].expires = new Date(Date.now() + 2000).toISOString();
  const { p, calls } = await open({ handle: handler(state) });
  await p.getByText(/尚无核准额度/).waitFor();
  await p.getByText('认证过期', { exact: true }).waitFor({ timeout: 4000 });
  assert.equal(
    await p
      .locator(
        '[data-section=people],[data-section=history],[data-section=jobs]',
      )
      .count(),
    0,
  );
  assert.ok(!calls.includes('browse') && !calls.includes('tasks'));
});

test('access refresh ignores stale company responses and never leaks a failed payload', async (t) => {
  const open = await client(t);
  const state = data('admin'),
    fallback = handler(state);
  const start = Promise.withResolvers(),
    done = Promise.withResolvers();
  let first = true,
    denied = false;
  const { p } = await open({
    handle: async (r, c) => {
      if (c.op === 'organizations' && first) {
        first = false;
        start.resolve();
        await done.promise;
        await r.fulfill({ json: [team({ name: 'Previous company' })] });
        return true;
      }
      if (c.op === 'modules' && denied) {
        await r.fulfill({
          status: 401,
          json: { message: 'private service context' },
        });
        return true;
      }
      return fallback(r, c);
    },
  });
  await start.promise;
  try {
    await p.evaluate(() => window.dispatchEvent(new Event('focus')));
    await p.locator('.enterprise-summary').waitFor({ timeout: 2000 });
  } finally {
    done.resolve();
  }
  await p.waitForTimeout(300);
  assert.doesNotMatch(await p.locator('main').innerText(), /Previous company/);
  denied = true;
  await p.evaluate(() => window.dispatchEvent(new Event('focus')));
  await p.locator('a[href="/login"]').waitFor({ timeout: 1800 });
  assert.equal(
    await p.locator('[data-team],article,.enterprise-summary').count(),
    0,
  );
  assert.doesNotMatch(
    await p.locator('main').innerText(),
    /private service context/,
  );
});

test('hovered navigation, pressed labels and language controls stay legible', async (t) => {
  const open = await client(t);
  const { p } = await open({ handle: handler(data('hr')), locale: 'en' });
  await p.locator('.enterprise-summary').waitFor();
  for (const node of await p
    .locator('.enterprise-top button,nav button,.s8-primary')
    .all()) {
    await node.hover();
    const ratio = await node.evaluate((el) => {
      const l = (s) =>
        s
          .match(/[\d.]+/g)
          .slice(0, 3)
          .reduce((acc, x, i) => {
            const c = Number(x) / 255;
            return (
              acc +
              [0.2126, 0.7152, 0.0722][i] *
                (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
            );
          }, 0);
      const a = l(getComputedStyle(el).color);
      let parent = el;
      while (getComputedStyle(parent).backgroundColor === 'rgba(0, 0, 0, 0)')
        parent = parent.parentElement;
      const b = l(getComputedStyle(parent).backgroundColor);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    });
    assert.ok(ratio >= 4.5, (await node.innerText()) + ' contrast ' + ratio);
  }
});

test('submission waits for the new organization version even when the readback is slow', async (t) => {
  const open = await client(t),
    state = data('rejected'),
    fallback = handler(state);
  const gate = Promise.withResolvers(),
    entered = Promise.withResolvers();
  let wrote = false;
  const { p } = await open({
    handle: async (r, c) => {
      if (c.op === 'editOrg') {
        assert.equal(c.revision, 3);
        state.rows = [team({ name: c.name, revision: 4, state: 'draft' })];
        wrote = true;
        await r.fulfill({ json: { org: key(1), revision: 4, state: 'draft' } });
        return true;
      }
      if (c.op === 'organizations' && wrote) {
        entered.resolve();
        await gate.promise;
      }
      return fallback(r, c);
    },
  });
  await p.getByRole('button', { name: '修改资料' }).click();
  await p.fill('[name=org]', 'New name');
  await p.getByRole('button', { name: '保存修改' }).click();
  try {
    await entered.promise;
    assert.equal(
      await p.locator('.enterprise-summary button:visible:enabled').count(),
      0,
      'old revision remains actionable',
    );
  } finally {
    gate.resolve();
  }
  await p.getByText('New name', { exact: true }).waitFor();
  assert.ok(await p.getByRole('button', { name: '提交认证' }).isEnabled());
});

test('P51 non-owners never fetch a ledger or submit an unverified spend', async t => {
  const open = await client(t);
  for (const role of ['hr','admin']) {
    const state = data(role);
    const fallback = handler(state);
    const job = {id:key(42),title:'Open position',revision:1,updated:new Date().toISOString(),
      spec:{skills:['react'],roles:[],cities:[],type:[],years:null}};
    const {p,calls}=await open({handle:async(route,cmd)=>{
      if (cmd.op === 'jobs' || cmd.op === 'match') {
        await route.fulfill({json:cmd.op === 'jobs'?[job]:{items:[],more:false}});
        return true;
      }
      return fallback(route,cmd);
    }});
    await p.locator('[data-section=jobs]').click();
    await p.locator('[data-job="'+job.id+'"]').click();
    await p.getByText(/额度尚未核实/).waitFor();
    await p.fill('[name=task-name]','Do not spend');
    const create=p.getByRole('button',{name:'创建任务草稿',exact:true});
    await create.waitFor();
    assert.ok(await create.isDisabled());
    assert.ok(calls.includes('jobs') && calls.includes('tasks'));
    assert.ok(!calls.some(op=>['usage','newTask','activate','arm','execute'].includes(op)));
    await p.close();
  }
});
