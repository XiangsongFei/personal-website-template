import test from 'node:test';
import assert from 'node:assert/strict';
import { features, mayProcess } from '../lib/talent/future.ts';
import { review, missing } from '../lib/talent/model.ts';
test('S8 grants no commercial or AI capability', () => {
  assert.ok(Object.isFrozen(features));
  assert.ok(Object.values(features).every((v) => v === false));
  const ref = { id: 'test', revision: 1 };
  for (const revoked of [true, false])
    assert.equal(
      mayProcess(
        { ...ref, fields: { roles: 'Frontend' } },
        { ...ref, allowed: ['roles'], revoked, expires: 2 },
        1,
      ),
      false,
    );
});
test('S8 completeness excludes personal information and anonymous links cannot be shared', () => {
  assert.deepEqual(
    missing({
      summary: 'a',
      roles: 'a',
      skills: 'a',
      education: 'a',
      cities: 'a',
      projects: 'a',
    }),
    [],
  );
  assert.equal(
    review({
      show: ['roles', 'website'],
      values: {
        roles: 'Frontend',
        website: 'https://example.sites.example.test',
      },
    }),
    'anonymous',
  );
});
