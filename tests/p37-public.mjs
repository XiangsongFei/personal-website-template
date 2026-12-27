// Compiled website, local fixture and intercepted origins only.
import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "../example-cv-users/.runtime/s8-tools/node_modules/playwright/index.mjs";
import { resumeContent } from "../app/data/resume.ts";
const out = process.env.P37_SHOTS;
const root = "https://example-cv.com";
const widths = [
  320, 360, 390, 430, 641, 720, 744, 768, 799, 800, 820, 900, 901, 1024, 1280,
  1440, 1920,
];
test("isolated public sample layout and host-scoped account links", async (t) => {
  const { default: worker } = await import("../dist/server/index.js");
  const shell = await worker.fetch(
    new Request("http://localhost/", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response(null, { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(shell.status, 200);
  const html = await shell.text();
  const browser = await chromium.launch({
    args: [
      "--disable-background-networking",
      "--host-resolver-rules=MAP * ~NOTFOUND",
    ],
  });
  t.after(() => browser.close());
  const results = [],
    bad = [];
  if (out) mkdirSync(out, { recursive: true });
  for (const [host, path, photo] of [
    [root, "/", false],
    [root, "/", true],
    ["https://person.sites.example-cv.com", "/", true],
    ["https://sites.example-cv.com", "/person", false],
    ["https://portfolio.example.invalid", "/", false],
    [root, "/person", false],
  ]) {
    const p = await browser.newPage({
      locale: "zh-CN",
      viewport: { width: 768, height: 960 },
      serviceWorkers: "block",
    });
    const payload = structuredClone(resumeContent);
    if (photo) payload.profile.photoUrl = host + "/synthetic.svg";
    if (host !== root) payload.locales.zh.experience = "保留自选标题";
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.name));
    await p.route("**/*", async (route) => {
      const u = new URL(route.request().url());
      if (u.origin !== host) {
        errors.push("outside");
        return route.abort();
      }
      if (u.pathname === "/api/locale")
        return route.fulfill({ json: { locale: "zh" } });
      if (u.pathname === "/api/resume") return route.fulfill({ json: payload });
      if (u.pathname === "/synthetic.svg")
        return route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#dbeae2"/><circle cx="200" cy="200" r="112" fill="#417459"/></svg>',
        });
      if (u.pathname.startsWith("/_next/") && !u.pathname.includes("..")) {
        const type = u.pathname.endsWith(".css")
          ? "text/css"
          : u.pathname.endsWith(".woff2")
            ? "font/woff2"
            : "application/javascript";
        return route.fulfill({
          body: readFileSync("dist/client" + u.pathname),
          contentType: type,
        });
      }
      if (u.pathname === path)
        return route.fulfill({ contentType: "text/html", body: html });
      return route.fulfill({ status: 404, body: "" });
    });
    await p.goto(host + path);
    await p.locator(".hero-copy").waitFor({ timeout: 9000 });
    if (photo) await p.locator(".portrait-wrap img").waitFor({ timeout: 3000 });
    for (const lang of ["zh", "en"]) {
      if (lang === "en") await p.locator(".sticky-nav button").press("Enter");
      await p.locator("main.locale-" + lang).waitFor();
      if (lang === "zh" && host !== root)
        assert.equal(
          await p.locator("#experience .section-label").innerText(),
          "保留自选标题",
        );
      if (lang === "zh" && host === root)
        assert.equal(
          await p.locator("#experience .section-label").innerText(),
          "实习经历",
        );
      for (const width of host === root && path === "/" ? widths : [768]) {
        await p.setViewportSize({ width, height: 960 });
        await p.evaluate(() => document.fonts.ready);
        await p.evaluate(() =>
          window.scrollTo({ top: 0, behavior: "instant" }),
        );
        await p.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(() => r(true))),
            ),
        );
        const row = await p.evaluate(() => {
          const rect = (q) => document.querySelector(q).getBoundingClientRect(),
            image = rect(".portrait-wrap"),
            copy = rect(".hero-copy");
          const dx =
              Math.min(copy.right, image.right) -
              Math.max(copy.left, image.left),
            dy =
              Math.min(copy.bottom, image.bottom) -
              Math.max(copy.top, image.top);
          const items = Array.from(
            document.querySelectorAll(".hero-actions a"),
          ).map((e) => e.getBoundingClientRect());
          return {
            overflow: document.documentElement.scrollWidth - innerWidth,
            overlap: Math.max(0, Math.min(dx, dy)),
            actionOverlap: items.some(
              (r) =>
                r.right > image.left &&
                r.left < image.right &&
                r.top < image.bottom &&
                r.bottom > image.top,
            ),
            outside: [...document.querySelectorAll("main *")]
              .filter((e) => e.getBoundingClientRect().right > innerWidth + 1)
              .slice(0, 3)
              .map((e) => [
                e.tagName,
                e.getAttribute("class"),
                e.parentElement?.tagName,
                e.closest("[class]")?.getAttribute("class"),
                Math.round(e.getBoundingClientRect().right),
              ]),
            links: [
              ...document.querySelectorAll(
                'a[href^="https://admin.example-cv.com/"]',
              ),
            ].map((el) => [el.href, el.innerText]),
          };
        });
        const isRoot = host === root && path === "/";
        if (isRoot) {
          const actions = p.locator(".demo-account a");
          for (const i of [0, 1]) {
            const link = actions.nth(i);
            assert.ok(await link.isVisible());
            const b = await link.boundingBox();
            assert.ok(b.height >= 44 && b.x >= 0 && b.x + b.width <= width);
            assert.ok(
              await link.evaluate((el) => {
                const r = el.getBoundingClientRect();
                return el.contains(
                  document.elementFromPoint(
                    r.left + r.width / 2,
                    r.top + r.height / 2,
                  ),
                );
              }),
              "Account link not reachable at " + width,
            );
            assert.equal(
              await link.getAttribute("referrerpolicy"),
              "no-referrer",
            );
          }
          if (width === 768) {
            await actions.first().focus();
            await p.keyboard.press("Tab");
            assert.ok(
              await actions
                .last()
                .evaluate((el) => document.activeElement === el),
            );
          }
        }
        const expected = isRoot
          ? [
              [
                "https://admin.example-cv.com/login",
                lang === "zh" ? "登录" : "Sign in",
              ],
              [
                "https://admin.example-cv.com/register",
                lang === "zh" ? "注册" : "Register",
              ],
            ]
          : [];
        const record = { width, lang, photo, host, path, ...row };
        results.push(record);
        if (
          row.overflow > 0 ||
          row.overlap > 0 ||
          row.actionOverlap ||
          JSON.stringify(row.links) !== JSON.stringify(expected)
        )
          bad.push(record);
        if (out && isRoot && photo && [390, 768, 820, 1440].includes(width))
          await p.screenshot({
            path: out + "/sample-" + lang + "-" + width + ".png",
          });
      }
    }
    assert.deepEqual(errors, []);
    await p.close();
  }
  if (out)
    writeFileSync(out + "/layout.json", JSON.stringify(results, null, 2));
  console.log("layout cases", results.length, "failures", bad.length);
  assert.deepEqual(bad, []);
});
