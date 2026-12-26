import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { parseRequirements } from '../../lib/matching/parser.ts';
import { explain, suggestions } from '../../lib/matching/explain.ts';
import { execute } from '../../scripts/s8/commands.mjs';
import { fixture } from './fixture.mjs';
test('bilingual AND/OR and ambiguous expressions', () => {
  for (const mode of ['rules', 'mock']) {
    for (const text of [
      'React OR SQL',
      'React or SQL',
      'Ｒｅａｃｔ　ＯＲ　ＳＱＬ',
      'React 或是 SQL',
      'React 或 SQL',
      'React或者SQL',
      'React OR SQL or Python',
    ])
      assert.equal(parseRequirements(text, mode).skillMode, 'any');
    for (const text of [
      'React 且 SQL',
      'React且SQL',
      'React 和 SQL',
      'React 与 SQL',
      'React and SQL',
      'React AND SQL',
      'React 并且 SQL',
      'React 及 SQL',
      'React 以及 SQL',
      'React ＆ SQL',
      'Ｒｅａｃｔ　且　ＳＱＬ',
      'React  \n AND  SQL',
    ])
      assert.equal(parseRequirements(text, mode).skillMode ?? 'all', 'all');
    for (const text of [
      'React 且 SQL 或 CSS',
      'React 且 或 SQL',
      'React or SQL 且 Go',
      'React 与 (SQL 或 Java)',
      'React 且',
      'React or',
      'React or SQL and CSS',
      'React / SQL',
      'React or (SQL and Python)',
      'React, SQL 或 Java',
      'React or Shanghai',
      'React 或 和 SQL',
    ])
      assert.equal(parseRequirements(text, mode), null, text);
  }
  assert.equal(
    parseRequirements('数据分析实习生，至少三年相关工作经验，熟悉 SQL').years,
    3,
  );
  assert.deepEqual(
    parseRequirements('Data analyst intern with 2+ yrs experience').type,
    ['internship'],
  );
});
test('React only, SQL only, both, undisclosed: save, reread, personal and enterprise truth table', async (t) => {
  const { org, call, actors, db, save } = await fixture(t, true);
  const ids = ['A', 'C', 'D', 'E'];
  const values = ['React', 'SQL', 'React, SQL', 'React, SQL'];
  for (const [i, tag] of ids.entries()) {
    const actor = actors[tag],
      { site, revision } = await execute(db, actor, { action: 'read' });
    await execute(db, actor, {
      action: 'save',
      site,
      revision,
      request: randomUUID(),
      draft: {
        values: {
          roles: 'Frontend',
          skills: values[i],
          cities: '上海',
          type: '全职',
        },
        show:
          i === 3
            ? ['roles', 'cities', 'type']
            : ['roles', 'skills', 'cities', 'type'],
        sources: {},
      },
    });
    await execute(db, actor, {
      action: 'confirm',
      site,
      revision: revision + 1,
      request: randomUUID(),
      agree: true,
      search: true,
      contact: false,
    });
  }
  for (const [text, mode, any] of [
    ['React or SQL', 'rules', true],
    ['React 或 SQL', 'rules', true],
    ['React or SQL', 'mock', true],
    ['React and SQL', 'rules', false],
    ['React和SQL', 'mock', false],
    ['React且SQL', 'rules', false],
    ['React 且 SQL', 'mock', false],
  ]) {
    const spec = {
      ...parseRequirements(text, mode),
      cities: ['shenzhen', 'shanghai'],
      type: ['part', 'full'],
    };
    const name = 'Internal ' + text;
    const { id } = await save({ spec, name });
    const job = (await call('B', { action: 'jobs', org })).find(
      (x) => x.id === id,
    );
    assert.deepEqual(job.spec, spec);
    assert.equal(job.name, name);
    if (!any) assert.equal(Object.hasOwn(job.spec, 'skillMode'), false);
    const selected = await call('B', {
      action: 'find',
      org,
      job: id,
      revision: 1,
      page: 0,
      only: ['skills', 'cities', 'type'],
    });
    const facts = selected.items.map((x) => x.facts.skills.join(',')).sort();
    assert.deepEqual(
      facts,
      any ? ['react', 'react,sql', 'sql'] : ['react,sql'],
    );
    for (const [i, tag] of ids.entries()) {
      const self = await call(tag, { action: 'compare', spec: job.spec });
      const proof = explain(spec, self.facts).filter(
        (x) => x.criterion === 'skills',
      );
      assert.equal(
        proof.every((r) => r.state === 'listed'),
        i === 2 || (any && i !== 3),
      );
      if (i === 3) assert.ok(proof.every((r) => r.state === 'unknown'));
      if (any && i !== 3) assert.deepEqual(suggestions(proof), []);
    }
  }
  await assert.rejects(
    save({ spec: { ...parseRequirements('SQL'), skillMode: 'xor' } }),
    { code: '22023' },
  );
});
