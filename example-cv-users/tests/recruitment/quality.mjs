import test from 'node:test';
import assert from 'node:assert/strict';
import { valid } from '../../lib/matching/model.ts';
import { parseCommand, permits } from '../../lib/recruitment/contract.ts';
import { fixture, facts } from './fixture.mjs';

test('the managed command contract accepts no synthetic privileges, spending, identity or free-form filters', () => {
  const full = [8, 9, 10, 11, 12, 13],
    id = crypto.randomUUID(),
    request = crypto.randomUUID();
  assert.ok(valid(facts));
  for (const value of [
    { op: 'approve', org: id, revision: 1, human: true, tag: 'R', request },
    { op: 'self', site: id },
    { op: 'saveDraft', revision: 0, spec: facts, request, user: id },
    {
      op: 'browse',
      org: id,
      page: 0,
      spec: { ...facts, skills: ['outsider'] },
    },
    { op: 'browse', org: id, page: 0, spec: { ...facts, age: 30 } },
    {
      op: 'publishCard',
      consentVersion: 1,
      show: ['skills'],
      search: true,
      agree: false,
      contact: false,
      preview: facts,
      revision: 1,
      request,
    },
    {
      op: 'publishCard',
      consentVersion: 1,
      show: ['name'],
      search: true,
      agree: true,
      contact: false,
      preview: facts,
      revision: 1,
      request,
    },
    {
      op: 'newTask',
      title: 'x',
      job: id,
      org: id,
      jobRevision: 2,
      jd: 'contact@example.invalid',
      request,
    },
    { op: 'pay', id, request },
    { op: 'order', org: id, request },
    { op: 'configure', request },
    {
      op: 'arm',
      org: id,
      task: id,
      id,
      human: false,
      request,
      version: 1,
      revision: 1,
    },
    { op: 'execute', task: id, human: true, request },
    { op: 'bulk', ids: [id], request },
  ])
    assert.equal(parseCommand(value), null);
  for (const [cmd, stage] of [
    ['inspect', 8],
    ['propose', 9],
    ['arm', 10],
    ['activate', 11],
    ['tasks', 12],
    ['usage', 13],
  ]) {
    assert.ok(permits(full, cmd));
    assert.ok(
      !permits(
        full.filter((k) => k !== stage),
        cmd,
      ),
    );
  }
  assert.ok(permits([9, 12], 'cancelTask'));
});
test('two application sessions, bounded timing, concurrent CAS and ownership after restart', async (t) => {
  const f = await fixture(t);
  await f.open();
  const actor = await f.account('bench'),
    foreign = await f.account('isolation');
  const profile = { op: 'saveDraft', spec: facts, revision: 0 };
  const { envelope } = await import('./native.mjs');
  const issue = async (spec) =>
    f.wire(
      '/rpc/ecv_recruitment_v1',
      'POST',
      await envelope(f, actor, 'recruitment_v1', {
        ...profile,
        spec,
        request: crypto.randomUUID(),
      }),
      actor.token,
    );
  const results = await Promise.all([
    issue(facts),
    issue({ ...facts, skills: ['go'] }),
  ]);
  assert.deepEqual(results.map((x) => x.status).sort(), [200, 409]);
  assert.ok(actor.site !== foreign.site);
  const stats = [];
  for (let i = 0; i < 20; i++) {
    const start = performance.now();
    const [one, two] = await Promise.all([
      f.post('bench', { op: 'self' }),
      f.post('isolation', { op: 'self' }),
    ]);
    stats.push(performance.now() - start);
    assert.equal(one.revision, 1);
    assert.equal(two.draft, null);
  }
  stats.sort((a, b) => a - b);
  console.log(
    'native local signed pair, milliseconds',
    JSON.stringify({
      pairs: 20,
      median: (stats[9] + stats[10]) / 2,
      p95: stats[18],
      rssMiB: Math.round(process.memoryUsage().rss / 1048576),
    }),
  );
  await f.restart();
  assert.equal((await f.post('bench', { op: 'self' })).revision, 1);
  assert.equal((await f.post('isolation', { op: 'self' })).draft, null);
  await f.sql(
    `BEGIN;SELECT pg_advisory_xact_lock(3303,5); UPDATE cv_product_private.accounts SET security_hold=true WHERE uid='${actor.id}'; COMMIT;`,
  );
  await f.post('bench', { op: 'self' }, 403);
  await f.sql(
    `BEGIN;SELECT pg_advisory_xact_lock(3303,5); UPDATE cv_product_private.accounts SET security_hold=false WHERE uid='${actor.id}'; COMMIT;`,
  );
  await f.post('bench', { op: 'self' }, 403);
  assert.equal((await f.post('isolation', { op: 'self' })).draft, null);
});
