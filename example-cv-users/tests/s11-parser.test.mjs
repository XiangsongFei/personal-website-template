import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRequirements } from '../lib/matching/parser.ts';
import { valid, empty } from '../lib/matching/model.ts';
test('bilingual requirements, explicit years of experience and local mock aliases', () => {
  const expected = {
    roles: ['frontend'],
    skills: ['react', 'sql'],
    cities: ['shanghai'],
    type: ['full'],
    years: 3,
  };
  assert.deepEqual(
    parseRequirements(
      '寻找上海的全职前端工程师，熟悉 React 和 SQL，至少 3 年工作经验。',
    ),
    expected,
  );
  assert.deepEqual(
    parseRequirements(
      'Looking for a full-time frontend engineer in Shanghai with React and SQL, 3+ years of experience.',
    ),
    expected,
  );
  assert.deepEqual(
    parseRequirements('前端开发，熟悉 TS 和 NodeJS', 'mock').skills,
    ['typescript', 'node'],
  );
  assert.equal(parseRequirements('前端开发，熟悉 TS 和 NodeJS', 'rules'), null);
  assert.deepEqual(parseRequirements('Backend, C++ and Go').skills, [
    'cpp',
    'go',
  ]);
  assert.equal(
    parseRequirements('Designer and 0 years of experience').years,
    0,
  );
});
test('unsupported or sensitive attributes and proxies never produce partial filters', () => {
  for (const text of [
    '年龄25岁 前端工程师',
    '只要女性 React',
    '北京户籍 SQL',
    'Shanghai native engineer',
    'React, top school only',
    '毕业年份 2025 Java',
    'Engineer, 25 years old',
    'user@example.invalid React',
    'React without SQL',
    '上海',
    'a'.repeat(501),
  ])
    for (const mode of ['rules', 'mock'])
      assert.equal(parseRequirements(text, mode), null, text);
  for (const extra of [
    { age: 21 },
    { school: 'other' },
    { skills: ['unknown'] },
    { cities: ['district'] },
    { years: 31 },
    { years: -1 },
    { skills: ['sql', 'sql'] },
  ])
    assert.equal(valid({ ...empty(), roles: ['frontend'], ...extra }), false);
});
