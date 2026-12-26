import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, profile } from './fixture.mjs';
test('create, reject, resubmit, verify, invalidate and disable', async (t) => {
  const { run, list } = await fixture(t);
  const { org } = await run('B', 'create', { profile });
  await assert.rejects(list('B', org), { code: '42501' });
  await run('B', 'submit', { org, revision: 1 });
  await assert.rejects(run('B', 'approve', { org, revision: 2 }), {
    code: '42501',
  });
  assert.equal((await run('R', 'home')).queue.length, 1);
  await assert.rejects(
    run('R', 'reject', { org, revision: 2, reason: '   ' }),
    { code: '22023' },
  );
  await run('R', 'reject', { org, revision: 2, reason: 'Explain the role' });
  assert.equal((await run('B', 'home')).orgs[0].reason, 'Explain the role');
  await run('B', 'edit', { org, revision: 3, profile });
  await run('B', 'submit', { org, revision: 4 });
  await run('R', 'approve', { org, revision: 5 });
  assert.deepEqual((await list('B', org)).items, []);
  await assert.rejects(list('D', org), { code: '42501' });
  await run('B', 'edit', { org, revision: 6, profile });
  await assert.rejects(list('B', org), { code: '42501' });
  await run('B', 'disable', { org, revision: 7 });
  await assert.rejects(run('B', 'edit', { org, revision: 8, profile }), {
    code: '42501',
  });
});
