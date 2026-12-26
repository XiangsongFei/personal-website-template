import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import { matchingApp } from '../../scripts/s11/app.mjs';
import { jsonSQL } from '../../scripts/s5/postgres-repository.mjs';
import { seed } from '../../scripts/s8/seed.mjs';
import { TEST_PASSWORD } from '../auth-fixture.mjs';
import assert from 'node:assert/strict';
const service = await matchingApp(41182, 30);
const { db, origin } = service;
let browser;
const stats = (a) => {
  const s = a.toSorted((x, y) => x - y);
  assert.equal(s.length, 20);
  return { n: s.length, median: (s[9] + s[10]) / 2, p95: s[18] };
};
try {
  browser = await chromium.launch();
  const p = await browser.newPage({
    locale: 'zh-CN',
    viewport: { width: 1440, height: 930 },
  });
  p.setDefaultTimeout(12000);
  let scope;
  p.on('request', (r) => {
    if (r.url() === origin + '/api/talent')
      scope = r.headers()['x-workspace-draft-scope'];
  });
  await p.goto(origin + '/login');
  await p.fill('[name=email]', 'user-d@example.invalid');
  await p.fill('[name=password]', TEST_PASSWORD);
  await p.press('[name=password]', 'Enter');
  await p.waitForURL('**/dashboard');
  await p.goto(origin + '/dashboard/matching');
  const org = await p
    .locator('[data-space] option')
    .last()
    .getAttribute('value');
  await p.selectOption('[data-space]', org);
  await p.fill('#requirement', '深圳 全职 React');
  await p.click('[data-action=parse]');
  await p.click('[data-action=save-job]');
  await p.locator('[data-action=find]').waitFor();
  const job = await p
    .locator('[data-job][aria-pressed=true]')
    .getAttribute('data-job');
  await p.check('[data-filter=skills]');
  await p.check('[data-filter=cities]');
  const payload = {
    org,
    job,
    revision: 1,
    action: 'find',
    only: ['skills', 'cities'],
    page: 0,
  };
  const actor = JSON.parse(
    await db.sql(
      "SELECT json_build_object('uid',s.uid,'sid',s.sid) FROM site_private.local_sessions s JOIN hr.people p ON p.uid=s.uid WHERE p.tag='D'",
    ),
  );
  let last = 30;
  for (const total of [30, 300, 1000]) {
    if (total > last) await seed(db, total - last);
    last = total;
    const plan = await db.sql(
      `BEGIN;SET LOCAL request.jwt.claims='{"sub":"${actor.uid}","session_id":"${actor.sid}"}';` +
        Array(20)
          .fill(
            `EXPLAIN (ANALYZE, FORMAT JSON) SELECT site_api.match_results(${jsonSQL(payload)});`,
          )
          .join('\n') +
        'COMMIT;',
      's5_gateway',
    );
    const sql = JSON.parse('[' + plan.replace(/\]\s*\n\s*\[/g, '],[') + ']')
      .flat()
      .map((x) => x['Execution Time']);
    const api = [],
      render = [],
      paint = [];
    for (let i = 0; i < 20; i++) {
      const begin = performance.now();
      const r = await p.request.post(origin + '/api/talent', {
        headers: { Origin: origin, 'X-Workspace-Draft-Scope': scope },
        data: { action: 'matching', payload },
      });
      assert.equal(r.status(), 200);
      const body = await r.json();
      api.push(performance.now() - begin);
      assert.ok(body.items.length && body.items.length <= 10);
      const sample = await p.evaluate(async () => {
        const button = document.querySelector('[data-action=find]');
        const container = button.closest('section');
        const start = performance.now();
        return new Promise((resolve, reject) => {
          let cleared = !container.querySelector('[data-match]');
          const observer = new MutationObserver(() => {
            const n = container.querySelectorAll('[data-match]').length;
            if (!n) {
              cleared = true;
              return;
            }
            if (!cleared) return;
            clearTimeout(timer);
            observer.disconnect();
            const commit = performance.now();
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                const end = performance.now();
                resolve({ rows: n, click: end - start, paint: end - commit });
              }),
            );
          });
          observer.observe(container, { childList: true, subtree: true });
          const timer = setTimeout(() => {
            observer.disconnect();
            reject(Error('no committed results'));
          }, 8000);
          button.click();
        });
      });
      assert.equal(sample.rows, body.items.length);
      render.push(sample.click);
      paint.push(sample.paint);
    }
    console.log(
      'METRIC',
      JSON.stringify({
        total,
        sql: stats(sql),
        http: stats(api),
        click: stats(render),
        afterDOM: stats(paint),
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
