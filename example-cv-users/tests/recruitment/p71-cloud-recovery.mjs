import test from 'node:test';
import assert from 'node:assert/strict';
import {
  client,
  press,
  confirm,
  section,
  stages,
  fit,
  out,
} from './p51-cloud-harness.mjs';

const key = (n) => '00000000-0000-4000-8000-0000000000' + n;
function snapshot() {
  const expires = new Date(Date.now() + 7200000).toISOString();
  return {
    modules: { stages, duty: null },
    organizations: [
      {
        org: key(71),
        name: 'Juniper A',
        profile: {},
        role: 'owner',
        revision: 3,
        state: 'approved',
        expires,
      },
      {
        org: key(72),
        name: 'Juniper B',
        profile: {},
        role: 'viewer',
        revision: 2,
        state: 'approved',
        expires,
      },
    ],
    usage: {
      provisioned: true,
      used: 4,
      limit: 20,
      active: 1,
      slots: 2,
      expires,
    },
    members: { sent: [], members: [], applications: [] },
    jobs: [],
    tasks: [],
    browse: { items: [], more: false },
    sent: { items: [], more: false },
  };
}
async function setup(t, intercept = async () => false) {
  const open = await client(t),
    data = snapshot();
  const result = await open({
    handle: async (r, c) => {
      if (await intercept(r, c, data)) return true;
      if (!(c.op in data)) return false;
      if (c.op === 'usage') assert.equal(c.org, key(71));
      await r.fulfill({ json: data[c.op] });
      return true;
    },
  });
  await result.p.locator('[data-capacity=ready]').waitFor();
  return { ...result, data };
}
const shortcut = (p, name) =>
  p.locator('[data-shortcut="' + name + '"]').press('Enter');
test('quick job protects changes; lost reply and receipt cannot re-enable an already saved form', async (t) => {
  let request;
  const { p, calls } = await setup(t, async (r, c) => {
    if (c.op === 'saveJob') {
      request = c.request;
      await r.abort('connectionfailed');
      return true;
    }
    if (c.op === 'receipt') {
      assert.equal(c.request, request);
      await r.fulfill({ json: { recorded: true, operation: 'saveJob' } });
      return true;
    }
    return false;
  });
  await shortcut(p, 'newJob');
  await p.waitForSelector('[name=title]:focus');
  await p.fill('[name=title]', 'Saved once');
  await p.check('[data-choice=skills-react]');
  confirm(p, false);
  await p.selectOption('[data-team]', key(72));
  assert.equal(await p.inputValue('[name=title]'), 'Saved once');
  await p.getByRole('button', { name: '保存岗位' }).evaluate((el) => {
    el.click();
    el.click();
  });
  await press(p, '核对回执');
  await p.getByText(/已找到原操作记录/).waitFor();
  assert.equal(calls.filter((op) => op === 'saveJob').length, 1);
  assert.equal(await p.locator('[name=title]').count(), 0);
});

test('organization switching checks unsent invitation and never moves input to a different team', async (t) => {
  const { p } = await setup(t);
  await shortcut(p, 'members');
  await p.fill('[name=invite-reference]', key(76));
  confirm(p, false);
  await p.selectOption('[data-team]', key(72));
  assert.equal(await p.inputValue('[name=invite-reference]'), key(76));
  confirm(p);
  await p.selectOption('[data-team]', key(72));
  await p.getByText('Juniper B', { exact: true }).waitFor();
  assert.equal(
    await p.locator('[name=invite-reference],[data-shortcut]').count(),
    0,
  );
  await p.selectOption('[data-team]', key(71));
  await shortcut(p, 'members');
  assert.equal(await p.inputValue('[name=invite-reference]'), '');
});
test('moving to results uses keyboard focus and cannot create an invitation', async (t) => {
  const { p, calls } = await setup(t);
  await section(p, 'people');
  for (const width of [320, 390, 768, 1440, 1920]) {
    await fit(p, 'results jump', width);
    await p.locator('[data-jump=results]').press('Enter');
    await p.waitForSelector('[data-results-start]:focus');
    assert.ok(
      await p
        .locator('[data-results-start]')
        .evaluate(
          (el) =>
            el.getBoundingClientRect().top >= 0 &&
            el.getBoundingClientRect().bottom <= innerHeight,
        ),
    );
  }
  assert.ok(
    !calls.some((x) => ['execute', 'propose', 'arm', 'newTask'].includes(x)),
  );
  await p.fill('[name=keyword]', 'React');
  assert.equal(await p.locator('[data-jump=results]:visible').count(), 0);
});

test('a denied ledger response hides previous organization tools, retry never authorizes a viewer', async (t) => {
  let revoked = false;
  const { p, data } = await setup(t, async (r, c) => {
    if (c.op === 'usage' && revoked) {
      await r.fulfill({ status: 403, json: { message: 'not public' } });
      return true;
    }
    return false;
  });
  await shortcut(p, 'newJob');
  await p.fill('[name=title]', 'Transient input');
  revoked = true;
  await p.evaluate(() => window.dispatchEvent(new Event('focus')));
  await p.getByText(/无法确认当前企业权限/).waitFor({ timeout: 2200 });
  assert.equal(await p.locator('[name=title],.enterprise-summary').count(), 0);
  assert.doesNotMatch(await p.locator('main').innerText(), /not public/);
  data.organizations[0].role = 'viewer';
  await press(p, '重新核对');
  await p.locator('[data-capacity=readonly]').waitFor();
  assert.equal(await p.locator('[data-shortcut]').count(), 0);
});

test('timeout blanks read results and manual retry restores the original draft without spending', async (t) => {
  let late = false;
  const gate = Promise.withResolvers();
  const { p, calls } = await setup(t, async (r, c) => {
    if (c.op === 'modules' && late) {
      late = false;
      await gate.promise;
      await r.abort('timedout');
      return true;
    }
    return false;
  });
  await shortcut(p, 'newJob');
  await p.fill('[name=title]', 'Keep local');
  late = true;
  await p.evaluate(() => window.dispatchEvent(new Event('focus')));
  try {
    await p
      .getByRole('alert')
      .filter({ hasText: /网络或服务异常/ })
      .waitFor({ timeout: 4900 });
    assert.equal(await p.locator('[name=title]:visible').count(), 0);
  } finally {
    gate.resolve();
  }
  await press(p, '重新检查');
  await p.locator('[name=title]').waitFor();
  assert.equal(await p.inputValue('[name=title]'), 'Keep local');
  assert.equal(calls.filter((x) => x === 'saveJob').length, 0);
  await p.screenshot({ path: out + '/recovered.png' });
});

test('recorded jobs retain the selected organization, not the first organization', async (t) => {
  let selected = false;
  const { p, calls, data } = await setup(t, async (r, c) => {
    if (c.op === 'saveJob') {
      assert.equal(c.org, key(72));
      await r.abort('connectionfailed');
      return true;
    }
    if (c.op === 'receipt') {
      await r.fulfill({ json: { recorded: true, operation: 'saveJob' } });
      return true;
    }
    if (c.op === 'taskAccess') {
      assert.equal(c.org,key(72));
      await r.fulfill({status:400,json:{unavailable:true}});
      return true;
    }
    if (c.op === 'usage' && selected) {
      assert.fail('a member must not read the owner ledger');
    }
    return false;
  });
  data.organizations[1].role = 'hr';
  await p.evaluate(() => window.dispatchEvent(new Event('focus')));
  await p
    .locator('option[value="' + key(72) + '"]')
    .filter({ hasText: '招聘人员' })
    .waitFor({ state: 'attached' });
  await p.selectOption('[data-team]', key(72));
  selected = true;
  await shortcut(p, 'newJob');
  await p.fill('[name=title]', 'Other workspace');
  await p.check('[data-choice=skills-react]');
  await press(p, '保存岗位');
  await press(p, '核对回执');
  await p.getByText(/已找到原操作记录/).waitFor();
  await p.locator('[data-current-org="' + key(72) + '"]').waitFor();
  assert.equal(await p.locator('[name=title]').count(), 0);
  assert.equal(calls.filter((k) => k === 'saveJob').length, 1);
});

test('quick job and editor handoff use the same saved revision and preserve match mode', async (t) => {
  const { p, calls } = await setup(t, async (r, c, data) => {
    if (c.op !== 'saveJob') return false;
    assert.equal(c.spec.skillMode, 'any');
    assert.equal(c.revision, 0);
    data.jobs = [
      {
        id: key(73),
        title: c.title,
        spec: c.spec,
        revision: 1,
        updated: new Date().toISOString(),
      },
    ];
    await r.fulfill({ json: { id: key(73), revision: 1 } });
    return true;
  });
  await shortcut(p, 'newJob');
  await p.fill('[name=title]', 'Analyst');
  await p.fill('textarea', 'React 或 SQL');
  await press(p, '本地解析');
  assert.equal(calls.includes('browse'), false);
  await press(p, '保存岗位');
  await p.getByText(/岗位已保存/).waitFor();
  await p.locator('[data-job]').waitFor();
  assert.equal(calls.filter((x) => x === 'saveJob').length, 1);
});

test('partial rollout and expired certification cannot retain the keyboard shortcut', async (t) => {
  const { p, data, calls } = await setup(t);
  await shortcut(p, 'newJob');
  await p.fill('[name=title]', 'Owner only');
  data.organizations[0].expires = new Date(Date.now() - 1000).toISOString();
  await p.evaluate(() => window.dispatchEvent(new Event('focus')));
  await p.getByText('认证过期', { exact: true }).waitFor({ timeout: 2000 });
  assert.equal(
    await p.locator('[name=title],[data-shortcut],[data-section=jobs]').count(),
    0,
  );
  assert.equal(calls.includes('saveJob'), false);
  data.organizations[0].expires = usageExpiry();
  data.modules.stages = [9];
  await p.evaluate(() => window.dispatchEvent(new Event('focus')));
  await p.getByText('已认证', { exact: true }).waitFor({ timeout: 2000 });
  assert.equal(
    await p.locator('[data-shortcut=newJob],[data-section=people]').count(),
    0,
  );
  function usageExpiry() {
    return new Date(Date.now() + 60000).toISOString();
  }
});

test('a late owner ledger cannot populate a viewer workspace', async (t) => {
  const open = await client(t),
    data = snapshot();
  const started = Promise.withResolvers(),
    finish = Promise.withResolvers();
  const { p, calls } = await open({
    handle: async (r, c) => {
      if (c.op === 'usage') {
        assert.equal(c.org, key(71));
        started.resolve();
        await finish.promise;
      }
      if (!(c.op in data)) return false;
      await r.fulfill({ json: data[c.op] });
      return true;
    },
  });
  try {
    await started.promise;
    await p.selectOption('[data-team]', key(72));
    await p.locator('[data-capacity=readonly]').waitFor();
  } finally {
    finish.resolve();
  }
  await p.waitForTimeout(250);
  assert.equal(await p.locator('.capacity-facts,[data-shortcut]').count(), 0);
  assert.equal(calls.filter((x) => x === 'usage').length, 1);
  assert.doesNotMatch(
    await p.locator('.enterprise-summary').innerText(),
    /Juniper A/,
  );
});

test('natural expiry switches to task maintenance and removes the old balance', async (t) => {
  const expires = new Date(Date.now() + 2700).toISOString();
  const { p, calls } = await setup(t, async (r, c, data) => {
    if (c.op !== 'usage') return false;
    await r.fulfill({ json: { ...data.usage, expires } });
    return true;
  });
  await section(p, 'jobs');
  await p.locator('.capacity-facts').waitFor();
  await p.locator('[data-capacity=expired]').waitFor({ timeout: 4500 });
  assert.ok(Date.now() >= Date.parse(expires));
  assert.equal(await p.locator('.capacity-facts').count(), 0);
  const retained = p.getByText('查看和停止已有任务', { exact: true });
  await retained.press('Enter');
  await p.getByText('暂无任务。', { exact: true }).waitFor();
  assert.ok(
    !calls.some((x) => ['newTask', 'activate', 'arm', 'execute'].includes(x)),
  );
});

test('job shortcuts refuse disabled stages and never expose a viewer editor', async (t) => {
  const { p, data } = await setup(t);
  await p.selectOption('[data-team]', key(72));
  await p.locator('[data-capacity=readonly]').waitFor();
  assert.equal(await p.locator('[data-shortcut]').count(), 0);
  await section(p, 'jobs');
  assert.equal(
    await p.getByRole('button', { name: '新建岗位', exact: true }).count(),
    0,
  );
  data.modules.stages = [8, 9, 10, 12, 13];
  await p.evaluate(() => window.dispatchEvent(new Event('focus')));
  await p
    .locator('[data-section=jobs]')
    .waitFor({ state: 'detached', timeout: 2000 });
  assert.equal(await p.locator('[name=title]').count(), 0);
});
