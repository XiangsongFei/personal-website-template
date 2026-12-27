import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, facts } from './fixture.mjs';
test(
  'two disposable clusters, synthetic data only, no privilege or contact revival',
  { timeout: 120000 },
  async (t) => {
    const first = await fixture(t);
    await first.open();
    const a = await first.account('one'),
      b = await first.account('two'),
      r = await first.account('three');
    await first.sql(
      `INSERT INTO cv_recruit.staff VALUES('${r.id}','review',now()+interval '2 hours')`,
    );
    await first.change('one', 'saveDraft', { revision: 0, spec: facts });
    await first.change('one', 'publishCard', {
      revision: 1,
      preview: facts,
      contact: true,
      agree: true,
      consentVersion: 1,
      search: true,
      show: ['roles', 'skills', 'type', 'cities', 'years'],
    });
    const { org } = await first.change('two', 'createOrg', {
      name: 'Restore sample',
    });
    await first.change('two', 'submitOrg', { org, revision: 1 });
    await first.change('three', 'approve', { org, revision: 2, human: true });
    const { id: job } = await first.change('two', 'saveJob', {
      org,
      title: 'Local only',
      spec: facts,
      revision: 0,
    });
    await first.sql(
      `INSERT INTO cv_recruit.limits VALUES('team:${org}',2,1,now()+interval '1 hour',1)`,
    );
    const { task } = await first.change('two', 'newTask', {
      org,
      job,
      jobRevision: 1,
      title: 'Plan',
      jd: 'Synthetic JD',
    });
    await first.change('two', 'activate', {
      org,
      task,
      revision: 1,
      human: true,
    });
    const rows = await first.rehearsalRows();
    assert.ok(
      !rows.includes(a.token) &&
        !rows.includes(b.token) &&
        !rows.includes(first.secret),
    );
    const targets = [
      ...rows.matchAll(/^INSERT INTO cv_recruit\.([a-z_]+)/gm),
    ].map((m) => m[1]);
    assert.deepEqual(targets.sort(), [
      'consents',
      'drafts',
      'jobs',
      'orgs',
      'tasks',
    ]);
    const second = await fixture(t);
    assert.notEqual(
      await first.sql(
        'SELECT system_identifier FROM pg_control_system()',
        true,
      ),
      await second.sql(
        'SELECT system_identifier FROM pg_control_system()',
        true,
      ),
    );
    const aa = await second.account('other-one'),
      bb = await second.account('other-two');
    const remapped = rows
      .replaceAll(a.id, aa.id)
      .replaceAll(a.site, aa.site)
      .replaceAll(b.id, bb.id)
      .replaceAll(b.site, bb.site);
    const stage = `BEGIN;
 ${remapped}
 UPDATE cv_recruit.drafts SET state='paused',rev=rev+1 WHERE state='active';
 UPDATE cv_recruit.orgs SET state='draft',expires=NULL,reason=NULL,rev=rev+1;
 UPDATE cv_recruit.tasks SET state='paused',rev=rev+1 WHERE state='active';
 `;
    await assert.rejects(second.sql(stage + 'SELECT 1/0;COMMIT;'), {
      code: '22012',
    });
    assert.equal(
      await second.sql('SELECT count(*) FROM cv_recruit.drafts'),
      '0',
    );
    await second.sql(stage + 'COMMIT;');
    await second.restart();
    await second.post('other-one', { op: 'self' }, 403);
    for (const table of [
      'cards',
      'staff',
      'limits',
      'intents',
      'members',
      'tickets',
      'cohort',
      'receipts',
    ])
      assert.equal(
        await second.sql('SELECT count(*) FROM cv_recruit.' + table),
        '0',
      );
    assert.equal(
      await second.sql('SELECT count(*) FROM cv_recruit.consents'),
      '1',
    );
    assert.equal(
      await second.sql('SELECT state FROM cv_recruit.tasks'),
      'paused',
    );
    await second.open();
    const home = await second.post('other-one', { op: 'self' });
    assert.deepEqual(home.draft, facts);
    assert.equal(home.state, 'paused');
    assert.equal(home.approved, null);
    assert.equal(home.contact, false);
    assert.equal(
      (await second.post('other-two', { op: 'organizations' }))[0].state,
      'draft',
    );
    await second.post('other-two', { op: 'browse', org }, 403);
    assert.equal((await first.post('one', { op: 'self' })).state, 'active');
    assert.equal(
      (await first.post('two', { op: 'tasks', org }))[0].state,
      'active',
    );
  },
);
