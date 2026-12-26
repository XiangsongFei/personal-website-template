import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import { enterpriseApp } from '../../scripts/s9/app.mjs';
import { directorySQL } from '../../scripts/s9/store.mjs';
import { TEST_PASSWORD } from '../auth-fixture.mjs';
import { seed } from '../../scripts/s8/seed.mjs';
import assert from 'node:assert/strict';
const service = await enterpriseApp(39182, 30);
const { db, origin } = service;
let browser;
function stats(values) {
  const sorted = values.toSorted((a, b) => a - b);
  return {
    n: values.length,
    median: (sorted[9] + sorted[10]) / 2,
    p95: sorted[18],
  };
}
try {
  browser = await chromium.launch();
  const p = await browser.newPage({
    locale: 'zh-CN',
    viewport: { width: 1440, height: 960 },
  });
  let scope;
  p.on('request', (r) => {
    if (r.url() === origin + '/api/talent')
      scope = r.headers()['x-workspace-draft-scope'];
  });
  await p.goto(origin + '/login');
  await p.fill('[name=email]', 'user-d@example.invalid');
  await p.fill('[name=password]', TEST_PASSWORD);
  await p.click('.account-form button[type=submit]');
  await p.waitForURL('**/dashboard');
  await p.goto(origin + '/dashboard/enterprise');
  await p.locator('[data-company]').click();
  await p.locator('[data-panel=search]').click();
  await p.locator('[data-detail]').first().waitFor();
  const org = await p.inputValue('[data-org]');
  const actor = JSON.parse(
    await db.sql(
      `SELECT json_build_object('id',s.uid,'sid',s.sid) FROM site_private.local_sessions s JOIN hr.people p ON p.uid=s.uid WHERE p.tag='D'`,
    ),
  );
  const body = {
    org,
    action: 'search',
    filters: { skills: 'React', cities: '深圳' },
    page: 0,
  };
  await p.fill('[name=skills]', 'React');
  await p.fill('[name=cities]', '深圳');
  let prior = 30;
  for (const total of [30, 300, 1000]) {
    if (total !== prior) await seed(db, total - prior);
    prior = total;
    const { start, sql } = directorySQL(actor, org, {
      action: body.action,
      filters: body.filters,
      page: 0,
    });
    const plan = await db.sql(
      start +
        Array(20)
          .fill(
            `EXPLAIN (ANALYZE,FORMAT JSON) SELECT coalesce(json_agg(r),'[]') FROM (SELECT page.*,page.id IN (SELECT hr.saved()) AS saved FROM (${sql}) page) r;`,
          )
          .join('\n') +
        'COMMIT;',
      's8_search',
    );
    const dbTimes = JSON.parse('[' + plan.replace(/\]\s*\n\s*\[/g, '],[') + ']')
      .flat()
      .map((x) => x['Execution Time']);
    assert.equal(dbTimes.length, 20);
    const http = [],
      paint = [],
      endToEnd = [];
    for (let i = 0; i < 20; i++) {
      const now = performance.now();
      const r = await p.request.post(origin + '/api/talent', {
        data: body,
        headers: { Origin: origin, 'X-Workspace-Draft-Scope': scope },
      });
      assert.equal(r.status(), 200);
      const data = await r.json();
      http.push(performance.now() - now);
      assert.ok(data.items.length);
      const metric = await p.evaluate(async () => {
        const submit = document.querySelector('.s8-search [type=submit]');
        const root = document.querySelector('[data-results]');
        const begin = performance.now();
        // Observe cleared results followed by a new committed page and two frames.
        return new Promise((resolve, reject) => {
          let cleared = false;
          const observer = new MutationObserver(() => {
            if (!root.children.length) cleared = true;
            if (!cleared || !root.children.length) return;
            observer.disconnect();
            clearTimeout(timer);
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                const end = performance.now();
                const resource = performance
                  .getEntriesByName(location.origin + '/api/talent')
                  .filter((r) => r.startTime >= begin)
                  .at(-1);
                if (!resource || !resource.responseEnd)
                  return reject(Error('missing timing'));
                resolve([
                  end - resource.responseEnd,
                  end - begin,
                  root.children.length,
                ]);
              }),
            );
          });
          observer.observe(root, { childList: true });
          const timer = setTimeout(() => {
            observer.disconnect();
            reject(Error('no fresh list'));
          }, 8000);
          submit.click();
        });
      });
      assert.equal(metric[2], data.items.length);
      paint.push(metric[0]);
      endToEnd.push(metric[1]);
    }
    console.log(
      'METRIC',
      JSON.stringify({
        total,
        dbMs: stats(dbTimes),
        httpMs: stats(http),
        paintMs: stats(paint),
        clickMs: stats(endToEnd),
        rssMiB: Math.round(process.memoryUsage().rss / 1048576),
      }),
    );
  }
} finally {
  try {
    await browser?.close();
  } finally {
    await service.close();
  }
}
