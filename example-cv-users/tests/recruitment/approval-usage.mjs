import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, facts } from './fixture.mjs';
async function setup(t) {
  const f = await fixture(t);
  const { sql, post, change, account } = f;
  await f.open();
  const reviewer = await account('r');
  await sql(
    `INSERT INTO cv_recruit.staff VALUES('${reviewer.id}','review',now()+interval '2 hours')`,
  );
  const { org } = await change('b', 'createOrg', { name: 'Task team' });
  await change('b', 'submitOrg', { org, revision: 1 });
  await change('r', 'approve', { org, revision: 2, human: true });
  await change('a', 'saveDraft', { revision: 0, spec: facts });
  await change('a', 'publishCard', {
    revision: 1,
    agree: true,
    search: true,
    contact: true,
    consentVersion: 1,
    preview: facts,
    show: Object.keys(facts),
  });
  const [hit] = (await post('b', { op: 'browse', org })).items;
  const { id: job } = await change('b', 'saveJob', {
    org,
    title: 'Dev',
    revision: 0,
    spec: facts,
  });
  const init = {
    org,
    job,
    jobRevision: 1,
    title: 'Review',
    jd: 'Review skills',
  };
  await change('b', 'newTask', init, 429);
  await sql(
    `INSERT INTO cv_recruit.limits VALUES('team:${org}',3,1,now()+interval '2 hours',1)`,
  );
  const { task } = await change('b', 'newTask', init);
  await change('b', 'activate', { org, task, revision: 1, human: true });
  const proposal = { org, id: hit.id, revision: hit.revision, human: true };
  const who = { org, task, id: hit.id, version: hit.revision, human: true };
  const used = async () => (await post('b', { op: 'usage', org })).used;
  return { ...f, org, task, proposal, who, used };
}
test('pending or cooling contacts cannot spend task capacity', async (t) => {
  const { change, proposal, who, used } = await setup(t);
  const { id } = await change('b', 'propose', proposal);
  await change('b', 'arm', { ...who, revision: 2 }, 409);
  await change('a', 'reply', { id, decision: 'declined' });
  await change('b', 'arm', { ...who, revision: 2 }, 429);
  assert.equal(await used(), 1);
});
test('another manual confirmation of the same active evidence reuses one valid ticket and allowance', async (t) => {
  const { change, who, used, sql, post, org } = await setup(t);
  const first = await change('b', 'arm', { ...who, revision: 2 });
  const second = await change('b', 'arm', { ...who, revision: 3 });
  assert.deepEqual(first, second);
  const detail = await post('b', {
    op: 'taskDetail',
    org,
    task: who.task,
    revision: 3,
  });
  assert.equal(detail.history.filter((row) => row.action === 'arm').length, 1);
  assert.equal(await used(), 2);
  assert.equal(await sql('SELECT count(*) FROM cv_recruit.tickets'), '1');
  const submit = {
    ...who,
    revision: 3,
    ticket: first.ticket,
    request: crypto.randomUUID(),
  };
  const out = await Promise.all([
    change('b', 'execute', submit),
    change('b', 'execute', submit),
  ]);
  assert.deepEqual(out[0], out[1]);
  assert.equal((await post('b', { op: 'sent', org })).length, 1);
  assert.equal(await used(), 2);
});
for (const reason of ['pending', 'expired allocation'])
  test('same approval request rechecks ' + reason, async (t) => {
    const { change, sql, used, who, proposal } = await setup(t);
    const request = { ...who, revision: 2, request: crypto.randomUUID() };
    const before = await change('b', 'arm', request);
    if (reason === 'pending') await change('b', 'propose', proposal);
    else
      await sql(
        "UPDATE cv_recruit.limits SET expires=clock_timestamp()-interval '1 second'",
      );
    await change('b', 'arm', request, reason === 'pending' ? 409 : 429);
    assert.equal(await used(), 2);
    assert.equal(await sql('SELECT count(*) FROM cv_recruit.tickets'), '1');
    assert.equal(
      new Date(await sql('SELECT expires FROM cv_recruit.tickets')).getTime(),
      Date.parse(before.expires),
    );
  });
test('competing approval requests at one version produce one ticket', async (t) => {
  const f = await setup(t);
  const { envelope } = await import('./native.mjs');
  const b = await f.account('b');
  const replies = await Promise.all(
    [0, 1].map(async () => {
      const body = {
        ...f.who,
        op: 'arm',
        request: crypto.randomUUID(),
        revision: 2,
      };
      return f.wire(
        '/rpc/ecv_recruitment_v1',
        'POST',
        await envelope(f, b, 'recruitment_v1', body),
        b.token,
      );
    }),
  );
  assert.deepEqual(replies.map((x) => x.status).sort(), [200, 409]);
  assert.deepEqual(
    await f.change('b', 'arm', { ...f.who, revision: 3 }),
    replies.find((x) => x.status === 200).body,
  );
  assert.equal(await f.used(), 2);
});
