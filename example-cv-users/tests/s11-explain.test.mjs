import test from 'node:test';
import assert from 'node:assert/strict';
import { explain, suggestions } from '../lib/matching/explain.ts';
import { empty } from '../lib/matching/model.ts';
test('unknown evidence remains unknown, including an unspecified experience reference', () => {
  const request = {
    ...empty(),
    skills: ['react', 'sql'],
    roles: ['frontend', 'backend'],
    years: 2,
  };
  const rows = explain(request, empty());
  assert.ok(rows.every((r) => r.state === 'unknown'));
  assert.deepEqual(suggestions(rows), ['react', 'sql']);
  const facts = { ...empty(), roles: ['backend'], skills: ['sql'], years: 0 };
  const result = explain(request, facts);
  assert.deepEqual(
    result.map((r) => r.state),
    ['listed', 'check', 'listed', 'check'],
  );
  assert.deepEqual(result.at(-1).observed, ['0']);
  assert.deepEqual(suggestions(result), ['react']);
  assert.deepEqual(
    explain(request, {
      ...facts,
      age: 25,
      gender: 'x',
      name: 'unknown',
      contact: false,
    }),
    result,
  );
  assert.deepEqual(explain(empty(), facts), []);
});
