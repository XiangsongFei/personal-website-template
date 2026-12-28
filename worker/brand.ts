const pages = new Map([
  ["/", ["home", "简历与职业发展", "Career & Portfolio"]],
  ["/templates", ["templates", "网站模板", "Website templates"]],
  ["/templates/classic", ["classic", "Classic 经典模板", "Classic template"]],
]);

export function brandPage(request: Request, url: URL, hrEnabled = false) {
  if (url.hostname !== "example-cv.com" || !["GET","HEAD"].includes(request.method)) return;
  const page = pages.get(url.pathname);
  if (!page) return;
  const [section, zh, en] = page;
  const lang = url.searchParams.get("lang");
  const english = lang === "en" || (lang !== "zh" && /^en\b/i.test(request.headers.get("accept-language") ?? ""));
  const title = "EXAMPLE_CV | " + (english ? en : zh).replaceAll("&", "&amp;");
  const description = english ? "Build a bilingual résumé and personal portfolio with EXAMPLE_CV." : "在 EXAMPLE_CV 制作双语简历和个人网站。";
  const html = `<!doctype html>
<html lang="${english ? "en" : "zh-CN"}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light"><meta name="referrer" content="no-referrer">
<title>${title}</title>
<meta name="description" content="${description}">
<meta property="og:type" content="website">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
<link rel="canonical" href="https://example-cv.com${url.pathname}">
<link rel="icon" href="/brand03/brand/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/brand03/assets/style.css">
</head><body data-edition="B" data-hr="${hrEnabled ? 'hr' : 'admin'}" data-page="${section}" data-root="/brand03/">
<noscript><a href="/demo">Classic · 查看完整示例</a></noscript>
<div id="app"></div><dialog aria-labelledby="modal-title"></dialog>
<script src="/brand03/assets/app.js"></script></body></html>`;
  return new Response(request.method === "HEAD" ? null : html, {headers: {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-cache", "vary": "Accept-Language",
    "content-security-policy": "default-src 'none'; style-src 'self'; img-src 'self' data:; script-src 'self'; form-action 'none'; base-uri 'none'",
  }});
}
