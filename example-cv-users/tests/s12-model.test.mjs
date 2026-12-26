import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analysis,
  localProvider,
  summarize,
  totals,
} from '../lib/agent/model.ts';
import { empty } from '../lib/matching/model.ts';
test('local JD preserves skill alternatives and never uses applicant identity', () => {
  const spec = { ...empty(), skills: ['react', 'sql'], skillMode: 'any' };
  assert.match(
    localProvider.describe({ goal: 'Demo', spec, locale: 'en' }),
    /React OR SQL/,
  );
  assert.match(analysis(spec, 'zh')[0], /React 或 SQL/);
  assert.equal(
    summarize(spec, { ...empty(), skills: ['sql'], name: 'Private' }, 'en'),
    '1 disclosed criteria align. Clarify 0 others manually.',
  );
  assert.deepEqual(
    totals([
      { state: 'ACCEPTED' },
      { state: 'PENDING' },
      { state: 'ACCEPTED' },
    ]),
    { ACCEPTED: 2, PENDING: 1 },
  );
});
