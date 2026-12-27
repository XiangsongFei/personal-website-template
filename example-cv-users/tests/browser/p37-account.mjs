import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { TEST_ORIGIN } from '../auth-fixture.mjs';
import { env } from '../fixtures/product-text.mjs';
import { runtime } from '../runtime.mjs';

const productShape = process.env.S5_PRODUCTION_BUILD === '1';
const origin = productShape ? env.USERS_APP_ORIGIN : TEST_ORIGIN;
for (const action of ['login', 'register'])
  test(
    'P37 ' +
      action +
      ' language readiness, keyboard, pending and interrupted submit',
    async (t) => {
      const output = process.env.NIGHT_SHOTS ?? '.runtime/p37-account';
      mkdirSync(output, { recursive: true });
      const errors = [];
      const mf = runtime({
        ...(productShape ? { bindings: env } : {}),
        outboundService: () => {
          errors.push('unexpected outbound');
          return new Response(null, { status: 503 });
        },
      });
      t.after(() => mf.dispose());
      const browser = await chromium.launch({
        args: [
          '--host-resolver-rules=MAP * ~NOTFOUND',
          '--disable-background-networking',
        ],
      });
      t.after(() => browser.close());
      for (const js of [false, true]) {
        const p = await browser.newPage({
          javaScriptEnabled: js,
          viewport: { width: 320, height: 790 },
          serviceWorkers: 'block',
        });
        p.setDefaultTimeout(9000);
        p.on('pageerror', (e) => errors.push(e.name));
        const gate = Promise.withResolvers();
        const posts = [];
        await p.route('**/*', async (route) => {
          const req = route.request(),
            url = new URL(req.url());
          if (url.origin !== origin) {
            errors.push('origin');
            return route.abort();
          }
          if (req.method() !== 'GET') {
            posts.push([req.method(), url.pathname]);
            await gate.promise;
            return route.abort('connectionfailed');
          }
          const headers = await req.allHeaders();
          delete headers['accept-encoding'];
          const res = await mf.dispatchFetch(req.url(), {
            headers,
            redirect: 'manual',
          });
          const out = Object.fromEntries(res.headers);
          for (const k of ['content-encoding', 'content-length', 'set-cookie'])
            delete out[k];
          return route.fulfill({
            status: res.status,
            headers: out,
            body: Buffer.from(await res.arrayBuffer()),
          });
        });
        assert.equal((await p.goto(origin + '/' + action)).status(), 200);
        const langs = p.locator('.ui-locale-switch');
        const status = p.locator('.account-loading');
        const submit = p.locator('.account-form [type=submit]');
        if (!js) {
          assert.match(await status.innerText(), /正在加载安全表单和语言选项/);
          assert.match(
            await status.innerText(),
            /Loading the secure form and language options/,
          );
          assert.equal(await langs.locator('button:disabled').count(), 2);
          assert.ok(await submit.isDisabled());
          await p.screenshot({ path: output + '/' + action + '-waiting.png' });
          assert.deepEqual(posts, []);
        } else {
          await p.waitForSelector('form[aria-busy=false]');
          assert.equal(await status.count(), 0);
          const english = langs.getByText('English');
          const value = 'demo@example.invalid';
          await p.fill('#email', value);
          await english.press('Enter');
          assert.equal(await p.inputValue('#email'), value);
          await p.reload();
          await p.waitForSelector('html[lang=en]');
          assert.equal(await english.getAttribute('aria-pressed'), 'true');
          for (const width of [320, 390, 768, 820, 1280]) {
            await p.setViewportSize({ width, height: 820 });
            assert.ok(
              await p.evaluate(
                () => document.documentElement.scrollWidth <= innerWidth,
              ),
              String(width),
            );
            if (width === 390)
              await p.screenshot({
                path: output + '/' + action + '-ready.png',
              });
          }
          await p.fill('#email', value);
          const generated = randomBytes(22).toString('hex');
          await p.fill('#password', generated);
          if (action === 'register') await p.fill('#confirmation', generated);
          try {
            await submit.press('Enter');
            await p.getByText(/Waiting for confirmation/).waitFor();
            assert.ok(await submit.isDisabled());
            await langs.getByText('中文').press('Enter');
            await p.getByText(/正在等待确认/).waitFor();
          } finally {
            gate.resolve();
          }
          await p.waitForSelector('form[aria-busy=false]');
          assert.equal(await p.inputValue('#password'), '');
          assert.deepEqual(posts, [['POST', '/api/account/' + action]]);
          assert.ok(await submit.isEnabled());
        }
        await p.close();
      }
      assert.deepEqual(errors, []);
    },
  );
