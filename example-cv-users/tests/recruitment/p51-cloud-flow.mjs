import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './worker.mjs';
import {
  client,
  button,
  press,
  confirm,
  fit,
  section,
  out,
} from './p51-cloud-harness.mjs';
async function world(t) {
  // Close the polling browser before the Worker and database are disposed.
  // All actors use separate contexts in the same test-local browser.
  const open = await client(t);
  const f = await setup(t);
  await f.open();
  const review = await f.account('audit');
  await f.sql(
    `INSERT INTO cv_recruit.staff VALUES('${review.id}','review',now()+interval '1 hour')`,
  );
  const actor = async (tag) => open({ session: await f.session(tag) });
  return { f, actor, open };
}
test(
  'enterprise creation, draft safety, rejection, edit, approval and disable',
  { timeout: 115000 },
  async (t) => {
    const { f, actor } = await world(t);
    const { p, calls } = await actor('start');
    await button(p, '创建企业').press('Enter');
    await p.fill('[name=org]', 'Linden Studio');
    await press(p, 'English');
    assert.equal(await p.inputValue('[name=org]'), 'Linden Studio');
    confirm(p, false);
    await press(p, 'Choose another option');
    assert.equal(await p.inputValue('[name=org]'), 'Linden Studio');
    await press(p, '中文');
    await press(p, '保存草稿');
    await press(p, '提交认证');
    await p.getByText('审核中', { exact: true }).waitFor();
    assert.ok(
      !calls.includes('browse') &&
        !calls.includes('usage') &&
        !calls.includes('jobs'),
    );
    const [item] = await f.post('audit', { op: 'reviewQueue' });
    await f.change('audit', 'reject', {
      org: item.org,
      revision: item.revision,
      human: true,
      reason: '核对企业名称',
    });
    await p.getByText(/核对企业名称/).waitFor();
    await press(p, '修改资料');
    await p.fill('[name=org]', 'Linden Labs');
    await press(p, '保存修改');
    await press(p, '提交认证');
    await p.getByText('审核中', { exact: true }).waitFor();
    const [next] = await f.post('audit', { op: 'reviewQueue' });
    assert.equal(next.name, 'Linden Labs');
    await f.change('audit', 'approve', {
      org: item.org,
      revision: next.revision,
      human: true,
    });
    await p.getByText(/尚无核准额度/).waitFor();
    await section(p, 'jobs');
    await press(p, '新建岗位');
    await p.fill('[name=title]', 'Web');
    await p.check('[data-choice=skills-react]');
    await press(p, '保存岗位');
    await p.locator('[data-job]').waitFor();
    assert.equal(await p.locator('[name=task-name]').count(), 0);
    await section(p, 'team');
    confirm(p);
    await press(p, '停用企业');
    await p.getByText('已停用', { exact: true }).waitFor();
    assert.equal(await p.locator('[data-section=jobs]').count(), 0);
  },
);

async function approved(f, tag, name) {
  const { org } = await f.change(tag, 'createOrg', {
    name,
    profile: { responsibility: 'Only the owner and reviewer' },
  });
  await f.change(tag, 'submitOrg', { org, revision: 1 });
  await f.change('audit', 'approve', { org, revision: 2, human: true });
  return org;
}
async function via(session, cmd, expected = 200) {
  const r = await session.visit('/api/recruitment', cmd);
  assert.equal(r.status, expected, cmd.op);
  return r.json();
}
test(
  'member requests, real role changes, two organizations and immediate server denial',
  { timeout: 140000 },
  async (t) => {
    const { f, open } = await world(t);
    const a = await approved(f, 'owner-a', 'Maple Hub');
    const b = await approved(f, 'owner-b', 'Willow Hub');
    const session = await f.session('recruiter');
    const { p, calls } = await open({ session });
    await press(p, '加入企业');
    await p.getByLabel('企业编号', { exact: true }).fill(a);
    await press(p, '申请加入');
    const ref = await p.locator('[data-application]').innerText();
    await f.change('owner-a', 'admit', {
      org: a,
      id: ref,
      revision: 3,
      human: true,
      access: 'hr',
    });
    const { application } = await via(session, {
      op: 'apply',
      org: b,
      request: crypto.randomUUID(),
    });
    await f.change('owner-b', 'admit', {
      org: b,
      id: application,
      revision: 3,
      human: true,
      access: 'viewer',
    });
    await p.locator('[data-team]').selectOption(a);
    await p.getByText('Maple Hub', { exact: true }).waitFor();
    assert.doesNotMatch(await p.locator('main').innerText(), /Only the owner/);
    await section(p, 'jobs');
    await press(p, '新建岗位');
    await p.fill('[name=title]', 'Do not transfer');
    confirm(p, false);
    await p.locator('[data-team]').selectOption(b);
    assert.equal(await p.inputValue('[name=title]'), 'Do not transfer');
    confirm(p);
    await p.locator('[data-team]').selectOption(b);
    await p.getByText('Willow Hub', { exact: true }).waitFor();
    assert.equal(
      await p.locator('[name=title],[data-section=history]').count(),
      0,
    );
    await section(p, 'jobs');
    assert.equal(await button(p, '新建岗位').count(), 0);
    assert.ok(!calls.includes('usage') && !calls.includes('members'));
    await via(session, { op: 'members', org: b }, 403);
    await p.locator('[data-team]').selectOption(a);
    await section(p, 'history');
    const roster = await f.post('owner-a', { op: 'members', org: a });
    const person = roster.members[0].id;
    await f.change('owner-a', 'changeRole', {
      id: person,
      org: a,
      revision: 4,
      human: true,
      access: 'viewer',
    });
    await via(session, { op: 'sent', org: a, page: 0 }, 403);
    await p.locator('[data-section=history]').waitFor({ state: 'detached' });
    await p.getByText('只读成员', { exact: true }).waitFor();
    await f.change('owner-a', 'remove', {
      id: person,
      org: a,
      revision: 5,
      human: true,
    });
    await via(session, { op: 'browse', org: a, page: 0 }, 403);
    await p.getByText(/当前企业访问已失效/).waitFor();
    assert.equal(await p.locator('.enterprise-summary,article').count(), 0);
    await p.locator('[data-team]').selectOption(b);
    await p.getByText('Willow Hub', { exact: true }).waitFor();
    confirm(p);
    await section(p, 'team');
    await press(p, '退出企业');
    await p.getByText(/当前企业访问已失效/).waitFor();
  },
);

test(
  'organization owner manages membership, protects own role and cannot approve a company',
  { timeout: 100000 },
  async (t) => {
    const { f, open } = await world(t);
    const session = await f.session('creator');
    const { org } = await via(session, {
      op: 'createOrg',
      name: 'Pine Lab',
      request: crypto.randomUUID(),
    });
    await via(session, {
      op: 'submitOrg',
      org,
      revision: 1,
      request: crypto.randomUUID(),
    });
    await via(
      session,
      {
        op: 'approve',
        org,
        revision: 2,
        human: true,
        request: crypto.randomUUID(),
      },
      403,
    );
    await f.change('audit', 'approve', { org, revision: 2, human: true });
    const { application } = await f.change('member', 'apply', { org });
    const { p } = await open({ session, width: 768 });
    await section(p, 'team');
    await press(p, '成员与申请');
    await p.getByText(application, { exact: true }).waitFor();
    await p.locator('.enterprise-row select').selectOption('admin');
    confirm(p);
    await press(p, '批准加入');
    await p.getByRole('heading', { name: '管理员', exact: true }).waitFor();
    assert.equal(await button(p, '移除成员').count(), 1);
    await p.locator('.enterprise-row select').selectOption('viewer');
    confirm(p);
    await press(p, '更新角色');
    await p.getByRole('heading', { name: '只读成员', exact: true }).waitFor();
    confirm(p);
    await press(p, '移除成员');
    await p.getByText(/暂无其他成员/).waitFor();
    assert.equal(
      (await via(session, { op: 'members', org })).members.length,
      0,
    );
  },
);

test(
  'job, rules JD, pause, resume, two human decisions, receipt, response and cancellation',
  { timeout: 150000 },
  async (t) => {
    const { f, open } = await world(t);
    const session = await f.session('lead');
    const { org } = await via(session, {
      op: 'createOrg',
      name: 'Project Iris',
      request: crypto.randomUUID(),
    });
    await via(session, {
      op: 'submitOrg',
      org,
      revision: 1,
      request: crypto.randomUUID(),
    });
    await f.change('audit', 'approve', { org, revision: 2, human: true });
    await f.sql(
      `INSERT INTO cv_recruit.limits VALUES('team:${org}',2,2,now()+interval '1 hour',1)`,
    );
    const spec = {
      roles: [],
      skills: ['react'],
      cities: [],
      type: [],
      years: null,
    };
    await f.change('artist', 'saveDraft', {
      revision: 0,
      spec,
      details: { summary: 'Secret synthesis' },
    });
    await f.change('artist', 'publishCard', {
      revision: 1,
      preview: spec,
      show: ['skills'],
      agree: true,
      search: true,
      contact: true,
      consentVersion: 2,
    });
    const { p, calls } = await open({ session, width: 390 });
    p.on('response', res => {
      const req = res.request();
      if (req.method() === 'POST') t.diagnostic(req.postDataJSON().op+' '+res.status());
    });
    await p.getByText(/本月剩余/).waitFor();
    await section(p, 'jobs');
    await press(p, '新建岗位');
    await p.fill('[name=title]', 'Hybrid Developer');
    await p.locator('textarea').fill('React 或 SQL');
    await press(p, '本地解析');
    await press(p, '保存岗位');
    await p.fill('[name=task-name]', 'One approved match');
    const jd = p.locator('textarea[rows="6"]');
    assert.equal(
      await jd.evaluate((el) => el.labels[0].firstChild.textContent.trim()),
      '职位说明',
    );
    assert.ok((await jd.inputValue()).length > 0);
    await jd.fill('A local job draft');
    await press(p, '创建任务草稿');
    confirm(p);
    await press(p, '确认启动');
    await press(p, '暂停任务');
    await press(p, '恢复任务');
    await button(p, '暂停任务').waitFor();
    await press(p, '单独复核');
    assert.doesNotMatch(
      await p.locator('main').innerText(),
      /Secret synthesis/,
    );
    confirm(p);
    await press(p, '确认复核并申请执行票');
    const execute = button(p, '最终人工确认');
    await execute.waitFor();
    await p.getByText(/本月额度已用完/).waitFor();
    await press(p, '返回列表');
    assert.equal(await execute.count(), 0);
    await press(p, '单独复核');
    await execute.waitFor();
    assert.equal(calls.filter(op => op === 'arm').length, 1);
    assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.tickets'), '1');
    assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.usage'), '2');
    await fit(p, 'approval', 390);
    await p.screenshot({ path: out + '/approval.png', fullPage: true });
    assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.intents'), '0');
    confirm(p, false);
    await execute.click();
    assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.intents'), '0');
    confirm(p);
    await execute.click();
    await p.getByText(/已发起意向 · 1/).waitFor();
    assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.intents'), '1');
    assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.usage'), '2');
    await p.getByText('任务报告与操作记录', { exact: true }).click();
    await p
      .getByText(/已确认意向/)
      .first()
      .waitFor();
    confirm(p);
    await press(p, '取消任务');
    await p
      .getByText(/One approved match · 已取消/)
      .first()
      .waitFor();
    await section(p, 'history');
    await p
      .getByText(/待回应/)
      .first()
      .waitFor();
    const [{ id }] = (await f.post('artist', { op: 'inbox', page: 0 })).rows;
    await f.change('artist', 'reply', { id, decision: 'accepted' });
    await p
      .getByText(/已接受/)
      .first()
      .waitFor();
    assert.equal(await button(p, '撤回').count(), 0);
  },
);

test(
  'signed projections: saved results, combined filters, AND versus OR and withdrawn detail',
  { timeout: 145000 },
  async (t) => {
    const { f, open } = await world(t);
    const session = await f.session('search');
    const { org } = await via(session, {
      op: 'createOrg',
      name: 'Studio One',
      request: crypto.randomUUID(),
    });
    await via(session, {
      op: 'submitOrg',
      org,
      revision: 1,
      request: crypto.randomUUID(),
    });
    await f.change('audit', 'approve', { org, revision: 2, human: true });
    const projection = process.env.P51_PREP
      ? JSON.parse(
          readFileSync(process.env.P51_PREP + '/synthetic.json', 'utf8'),
        ).projection
      : [['react'], ['sql'], ['react', 'sql'], []].map((visible) => ({
          visible,
          matchOR: !!visible.length,
          matchAND: visible.length === 2,
        }));
    assert.equal(projection.length, 4);
    const tags = new Map();
    for (let i = 0; i < 12; i++) {
      const tag = 'synth' + i,
        shown = i < 4 ? projection[i].visible : ['python'];
      const preview = {
        roles: ['engineer'],
        cities: ['shanghai'],
        type: [],
        years: null,
        skills: shown,
      };
      const { id } = await f.account(tag);
      tags.set(id, tag);
      const spec = { ...preview, skills: i === 3 ? ['react', 'sql'] : shown };
      await f.change(tag, 'saveDraft', {
        spec,
        revision: 0,
        details: { summary: 'Private fixture only' },
      });
      await f.change(tag, 'publishCard', {
        revision: 1,
        preview,
        show: ['roles', 'cities', ...(shown.length ? ['skills'] : [])],
        consentVersion: 2,
        agree: true,
        search: true,
        contact: true,
      });
    }
    const view = async (page) => via(session, { op: 'browse', org, page });
    const pages = await Promise.all([view(0), view(1)]);
    assert.deepEqual(
      pages.map((a) => a.items.length),
      [10, 2],
    );
    assert.equal(
      new Set(pages.flatMap((a) => a.items.map((i) => i.id))).size,
      12,
    );
    const { p } = await open({ session });
    await section(p, 'people');
    await press(p, '下一页');
    await p.getByText(/本页结果 · 2/).waitFor();
    await press(p, '上一页');
    await p.fill('[name=keyword]', 'React');
    const filter = p.locator('[data-filter=cities-shanghai]');
    await filter.locator('xpath=ancestor::details[1]/summary').click();
    await filter.check();
    await press(p, '应用筛选');
    await p.getByText(/本页结果 · 2/).waitFor();
    await button(p, '收藏').first().click();
    await button(p, '取消收藏').waitFor();
    await p.getByLabel('仅收藏', { exact: true }).check();
    await p.getByText(/本页结果 · 1 ·/).waitFor();
    await press(p, '取消收藏');
    await p.getByText(/本页结果 · 0/).waitFor();
    await press(p, '清空筛选');
    await p.getByText(/本页结果 · 10/).waitFor();
    await section(p, 'jobs');
    for (const [mode, prompt] of [
      ['matchAND', 'React 且 SQL'],
      ['matchOR', 'React or SQL'],
    ]) {
      await press(p, '新建岗位');
      await p.fill('[name=title]', mode);
      await p.locator('textarea').fill(prompt);
      await press(p, '本地解析');
      await press(p, '保存岗位');
      await p
        .getByText(
          new RegExp(
            '本页结果 · ' + projection.filter((x) => x[mode]).length + ' ·',
          ),
        )
        .waitFor();
      const job = (await via(session, { op: 'jobs', org })).find(
        (j) => j.title === mode,
      );
      assert.equal(
        job.spec.skillMode ?? 'all',
        mode === 'matchOR' ? 'any' : 'all',
      );
      assert.doesNotMatch(
        await p.locator('main').innerText(),
        /Private fixture only/,
      );
    }
    await button(p, '单独复核').first().click();
    await p.getByText('逐项依据', { exact: true }).waitFor();
    await fit(p, 'details', 320);
    await p.screenshot({ path: out + '/details.png', fullPage: true });
    await press(p, '收藏');
    await button(p, '取消收藏').waitFor();
    const [target] = (
      await via(session, { op: 'browse', org, page: 0, saved: true })
    ).items;
    const owner = await f.sql(
      `SELECT account FROM cv_recruit.cards WHERE handle='${target.id}'`,
    );
    assert.ok(tags.has(owner));
    await f.change(tags.get(owner), 'withdraw', { revision: 2, agree: true });
    await p
      .locator('button', { hasText: '取消收藏' })
      .waitFor({ state: 'detached' });
    assert.equal(
      (
        await via(session, {
          op: 'inspect',
          org,
          id: target.id,
          revision: target.revision,
        })
      ).items.length,
      0,
    );
    assert.equal(
      (await via(session, { op: 'browse', org, page: 0, saved: true })).items
        .length,
      0,
    );
  },
);

test(
  'member reference invitation and explicit acceptance do not grant billing access',
  { timeout: 95000 },
  async (t) => {
    const { f, open } = await world(t);
    const admin = await f.session('inviter'),
      candidate = await f.session('invited');
    const { org } = await via(admin, {
      op: 'createOrg',
      name: 'Dune Studio',
      request: crypto.randomUUID(),
    });
    await via(admin, {
      op: 'submitOrg',
      org,
      revision: 1,
      request: crypto.randomUUID(),
    });
    await f.change('audit', 'approve', { org, revision: 2, human: true });
    const a = await open({ session: admin, width: 1440 }),
      b = await open({ session: candidate, width: 390 });
    await press(b.p, '加入企业');
    await press(b.p, '生成邀请编号');
    const ref = await b.p.locator('[data-invite-ref]').innerText();
    await section(a.p, 'team');
    await press(a.p, '成员与申请');
    await a.p.fill('[name=invite-reference]', ref);
    await a.p.selectOption('[name=invite-role]', 'hr');
    confirm(a.p);
    await press(a.p, '发起成员邀请');
    await button(b.p, '接受邀请').waitFor();
    assert.equal((await via(candidate, { op: 'organizations' })).length, 0);
    confirm(b.p);
    await press(b.p, '接受邀请');
    await b.p.selectOption('[data-team]', org);
    await b.p.getByText('招聘人员', { exact: true }).waitFor();
    await b.p.getByText(/仅所有者可查看额度/).waitFor();
    assert.ok(!b.calls.includes('usage'));
    await via(candidate, { op: 'usage', org }, 403);
    await section(b.p, 'team');
    assert.equal(await button(b.p, '成员与申请').count(), 0);
    await fit(b.p, 'member', 320);
  },
);

test(
  'contact can be withdrawn, repeated receipts and revoked contact are enforced by the original RPC',
  { timeout: 95000 },
  async (t) => {
    const { f, open } = await world(t);
    const session = await f.session('requester');
    const { org } = await via(session, {
      op: 'createOrg',
      name: 'Tide',
      request: crypto.randomUUID(),
    });
    await via(session, {
      op: 'submitOrg',
      org,
      revision: 1,
      request: crypto.randomUUID(),
    });
    await f.change('audit', 'approve', { org, revision: 2, human: true });
    const spec = {
      roles: ['engineer'],
      skills: [],
      cities: [],
      type: [],
      years: null,
    };
    await f.change('target', 'saveDraft', { spec, revision: 0 });
    await f.change('target', 'publishCard', {
      preview: spec,
      revision: 1,
      show: ['roles'],
      consentVersion: 2,
      agree: true,
      search: true,
      contact: true,
    });
    const { p, calls } = await open({ session, width: 768 });
    await section(p, 'people');
    await press(p, '单独复核');
    confirm(p, false);
    await press(p, '发起站内意向');
    assert.ok(!calls.includes('propose'));
    confirm(p);
    await press(p, '发起站内意向');
    await p.getByText(/回执/).first().waitFor();
    await section(p, 'history');
    confirm(p);
    await press(p, '撤回');
    await p.locator('article').filter({ hasText: '已取消' }).waitFor();
    assert.equal(
      (await via(session, { op: 'sent', org, page: 0 })).items[0].state,
      'cancelled',
    );
    assert.equal(await button(p, '撤回').count(), 0);
    const card = (await via(session, { op: 'browse', org, page: 0 })).items[0];
    const cmd = {
      op: 'star',
      org,
      id: card.id,
      revision: card.revision,
      request: crypto.randomUUID(),
    };
    const [first, second] = await Promise.all([
      via(session, cmd),
      via(session, cmd),
    ]);
    assert.deepEqual(first, second);
    assert.equal(
      (await via(session, { op: 'browse', org, page: 0, saved: true })).items
        .length,
      1,
    );
    await f.change('target', 'revokeContact', { revision: 2 });
    await via(
      session,
      {
        op: 'propose',
        org,
        id: card.id,
        revision: card.revision,
        request: crypto.randomUUID(),
        human: true,
      },
      403,
    );
    assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.intents'), '1');
  },
);

test(
  'expiry disables new tasks but keeps reports, pause and cancellation without further charges',
  { timeout: 90000 },
  async (t) => {
    const { f, open } = await world(t);
    const session = await f.session('maintain');
    const write = (cmd) =>
      via(session, { ...cmd, request: crypto.randomUUID() });
    const { org } = await write({ op: 'createOrg', name: 'Atlas Demo' });
    await write({ op: 'submitOrg', org, revision: 1 });
    await f.change('audit', 'approve', { org, revision: 2, human: true });
    await f.sql(
      `INSERT INTO cv_recruit.limits VALUES('team:${org}',20,2,now()+interval '1 hour',1)`,
    );
    const spec = {
      skills: ['react'],
      cities: [],
      roles: [],
      type: [],
      years: null,
    };
    const { id: job } = await write({
      op: 'saveJob',
      org,
      title: 'Operations',
      spec,
      revision: 0,
    });
    const { task } = await write({
      op: 'newTask',
      org,
      job,
      jobRevision: 1,
      title: 'Legacy task',
      jd: 'Test description',
    });
    await write({ op: 'activate', org, task, revision: 1, human: true });
    const { p, calls } = await open({ session });
    await p.getByText(/本月剩余 19/).waitFor();
    await f.sql(
      `UPDATE cv_recruit.limits SET expires=now()-interval '1 second' WHERE scope='team:${org}'`,
    );
    await p.getByText(/企业额度已到期/).waitFor();
    await section(p, 'jobs');
    await p.locator('[data-job]').click();
    assert.equal(await button(p, '创建任务草稿').count(), 0);
    await p.getByText('查看和停止已有任务', { exact: true }).click();
    await button(p, 'Legacy task · 执行中').click();
    await p.getByText('任务报告与操作记录', { exact: true }).waitFor();
    await press(p, '暂停任务');
    await button(p, 'Legacy task · 已暂停').waitFor();
    assert.equal((await via(session, { op: 'tasks', org }))[0].state, 'paused');
    confirm(p);
    await press(p, '取消任务');
    await button(p, 'Legacy task · 已取消').waitFor();
    assert.equal(
      (await via(session, { op: 'tasks', org }))[0].state,
      'cancelled',
    );
    assert.ok(!calls.includes('newTask') && !calls.includes('activate'));
    assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.usage'), '1');
  },
);

test('expired organizations require a confirmed draft before independent review', async t => {
  const { f, open } = await world(t);
  const session = await f.session('renewal');
  const { org } = await via(session, {
    op: 'createOrg', name: 'Pine Office', profile: {city:'上海'}, request: crypto.randomUUID(),
  });
  await via(session, {op:'submitOrg',org,revision:1,request:crypto.randomUUID()});
  await f.change('audit','approve',{org,revision:2,human:true});
  await f.sql(`UPDATE cv_recruit.orgs SET expires=now()-interval '1 second' WHERE id='${org}'`);
  await via(session,{op:'submitOrg',org,revision:3,request:crypto.randomUUID()},403);
  const {p,calls} = await open({session});
  await p.getByText('认证过期',{exact:true}).waitFor();
  assert.equal(await button(p,'提交认证').count(),0);
  await press(p,'核对资料并续审');
  confirm(p,false);
  await press(p,'保存为待提交草稿');
  assert.ok(!calls.includes('editOrg'));
  confirm(p);
  await press(p,'保存为待提交草稿');
  await p.getByText('草稿',{exact:true}).waitFor();
  assert.equal(calls.filter(x=>x==='editOrg').length,1);
  assert.ok(!calls.includes('submitOrg'));
  const [draft]=await via(session,{op:'organizations'});
  assert.equal(draft.state,'draft');
  assert.equal(draft.revision,4);
  assert.equal(draft.profile.city,'上海');
  await press(p,'提交认证');
  await p.getByText('审核中',{exact:true}).waitFor();
  const [pending]=await f.post('audit',{op:'reviewQueue'});
  assert.equal(pending.org,org);
  assert.equal(pending.revision,5);
  assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.limits'),'0');
});
