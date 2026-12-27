// Browser-only host. Queries go through the signed, isolated Worker or the
// explicit synthetic presentation fixture. There is no external fallback.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import { mkdirSync } from 'node:fs';
import { workspaceScopeHeader } from '../../lib/editor/introduction-dto.ts';
export const out = process.env.P51_SHOTS ?? '.runtime/p51';
mkdirSync(out, { recursive: true });
const bundle = await build({
  stdin: {
    loader: 'tsx',
    resolveDir: process.cwd(),
    contents: `
 import {createRoot} from 'react-dom/client';
 import {UiLocaleProvider} from './app/_components/ui-locale';
 import './app/users.css';import './app/dashboard.css';
 import './app/dashboard/talent/talent.css';import './app/dashboard/matching/matching.css';import './app/dashboard/recruitment/careers.css';
 import {EnterpriseWorkspace} from './app/dashboard/recruitment/enterprise-workspace';
 const root=createRoot(document.getElementById('app'));
 window.renderEnterprise=props=>root.render(<UiLocaleProvider pageTitle="dashboard"><EnterpriseWorkspace {...props}/></UiLocaleProvider>);
 `,
  },
  bundle: true,
  write: false,
  jsx: 'automatic',
  outdir: 'unused',
  define: { 'process.env.NODE_ENV': '"production"' },
});
export const button = (p, name) => p.getByRole('button', { name, exact: true });
export const press = (p, name) => button(p, name).click();
export const confirm = (p, accept = true) =>
  p.once('dialog', (d) => (accept ? d.accept() : d.dismiss()));
export const section = (p, id) =>
  p.locator('[data-section="' + id + '"]').click();
export const stages = [8, 9, 10, 11, 12, 13];
export async function client(t) {
  const browser = await chromium.launch({
    ...(process.env.RECRUITMENT_BROWSER === 'chrome' ? { channel: 'chrome' } : {}),
    args: [
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-background-networking',
    ],
  });
  const errors = [];
  t.after(async () => {
    await browser.close();
    assert.deepEqual(errors, []);
  });
  return async function open({
    session,
    handle,
    width = 390,
    locale = 'zh',
    enabled = stages,
  } = {}) {
    const origin = 'https://enterprise.example.invalid';
    const scope = session?.scope ?? 'synthetic-workspace';
    const p = await browser.newPage({
      locale: 'zh-CN',
      viewport: { width, height: 850 },
      serviceWorkers: 'block',
    });
    p.setDefaultTimeout(14000);
    const calls = [];
    p.on('pageerror', (e) => errors.push(e.name));
    p.on('console', (m) => {
      if (
        m.type() === 'error' &&
        !m.text().startsWith('Failed to load resource')
      )
        errors.push(m.text().slice(0, 70));
    });
    await p.route('**/*', async (r) => {
      const req = r.request(),
        u = new URL(req.url());
      if (u.origin !== origin) {
        errors.push('external');
        return r.abort();
      }
      if (req.method() === 'GET' && u.pathname === '/')
        return r.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html lang="zh-CN"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><div id="app"></div></html>',
        });
      if (
        req.method() === 'GET' &&
        u.pathname === '/dashboard' &&
        u.search === '?personal=1'
      )
        return r.fulfill({ body: 'personal', contentType: 'text/plain' });
      if (
        u.pathname !== '/api/recruitment' ||
        req.method() !== 'POST' ||
        req.headers()[workspaceScopeHeader.toLowerCase()] !== scope
      ) {
        errors.push('wrong route or workspace');
        return r.abort();
      }
      const c = req.postDataJSON();
      calls.push(c.op);
      if (
        [
          'self',
          'inbox',
          'reviewQueue',
          'desk',
          'reports',
          'report',
          'approve',
          'reject',
          'source',
        ].includes(c.op)
      ) {
        errors.push(c.op);
        return r.abort();
      }
      if (handle && (await handle(r, c))) return;
      if (!session) {
        errors.push('unexpected ' + c.op);
        return r.abort();
      }
      const res = await session.visit(u.pathname, c, 'POST', {
        [workspaceScopeHeader]: scope,
      });
      assert.match(res.headers.get('cache-control'), /no-store/);
      return r.fulfill({
        status: res.status,
        contentType: 'application/json',
        body: Buffer.from(await res.arrayBuffer()),
      });
    });
    async function load() {
      await p.goto(origin + '/');
      await p.evaluate(
        (l) => localStorage.setItem('example-cv-users:locale', l),
        locale,
      );
      for (const f of bundle.outputFiles) {
        if (f.path.endsWith('.css')) await p.addStyleTag({ content: f.text });
        else await p.addScriptTag({ content: f.text });
      }
      await p.evaluate((props) => window.renderEnterprise(props), {
        scope,
        enabled,
      });
    }
    await load();
    return { p, calls, load };
  };
}
export async function fit(p, key, width, height = 850) {
  await p.setViewportSize({ width, height });
  await p.evaluate(() => document.fonts.ready);
  await p.evaluate(
    () =>
      new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r(1))),
      ),
  );
  const result = await p.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - innerWidth,
    clipped: [
      ...document.querySelectorAll(
        'main button,main select,main textarea,main input',
      ),
    ]
      .filter((el) => {
        const b = el.getBoundingClientRect();
        return (
          b.width > 0 &&
          (b.left < 0 ||
            b.right > innerWidth + 0.5 ||
            (el.tagName === 'BUTTON' && el.scrollWidth > el.clientWidth + 1))
        );
      })
      .map((el) => el.tagName + ' ' + el.innerText.slice(0, 16)),
  }));
  assert.deepEqual(
    result,
    { overflow: 0, clipped: [] },
    key + ' ' + width + ' ' + JSON.stringify(result),
  );
}
