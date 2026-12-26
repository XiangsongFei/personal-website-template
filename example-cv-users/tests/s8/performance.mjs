import { database } from '../../scripts/s8/database.mjs';
import { seed } from '../../scripts/s8/seed.mjs';
import { search, query } from '../../scripts/s8/search.mjs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
const db = await database();
const stats = (arr) => {
  arr.sort((a, b) => a - b);
  return { median: (arr[9] + arr[10]) / 2, p95: arr[18] };
};
try {
  await db.sql('UPDATE talent.runtime SET enabled=true');
  let n = 0;
  for (const total of [30, 300, 1000]) {
    await seed(db, total - n);
    n = total;
    const list = (filters = {}, page = 0) => ({
      action: 'search',
      filters,
      page,
    });
    const row = (await search(db, list())).items[0];
    const visible = Number(
      await db.sql('SELECT count(id) FROM talent.projection', 's8_search'),
    );
    const data = { total, visible, metrics: {} };
    for (const [name, cmd] of Object.entries({
      list: list(),
      combined: list({ cities: '深圳', skills: 'React', industry: 'Tech' }),
      keyword: list({ q: '数据分析' }),
      detail: { action: 'detail', id: row.id },
      page: list({}, 1),
    })) {
      const sql = query(cmd);
      const results = await db.sql(
        Array(20)
          .fill('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' + sql + ';')
          .join('\n'),
        's8_search',
      );
      const plans = JSON.parse(
        '[' + results.replace(/\]\s*\n\s*\[/g, '],[') + ']',
      ).flat();
      assert.equal(plans.length, 20);
      const wall = [];
      for (let i = 0; i < 20; i++) {
        const start = performance.now();
        const result = await search(db, cmd);
        wall.push(performance.now() - start);
        assert.ok(
          name === 'detail' ? result.id === row.id : result.items.length > 0,
        );
      }
      data.metrics[name] = {
        ms: stats(plans.map((p) => p['Execution Time'])),
        adapterMs: stats(wall),
        indexes: [
          ...new Set(
            [
              ...JSON.stringify(plans[0]).matchAll(/"Index Name":"([^"]+)"/g),
            ].map((m) => m[1]),
          ),
        ],
        rows: plans[0].Plan['Actual Rows'],
      };
    }
    data.rssMiB = Math.round(process.memoryUsage().rss / 1048576);
    data.container = execFileSync(
      'docker',
      ['stats', '--no-stream', '--format', '{{.MemUsage}} {{.CPUPerc}}', db.id],
      { encoding: 'utf8' },
    ).trim();
    console.log(JSON.stringify(data));
  }
} finally {
  await db.close();
}
