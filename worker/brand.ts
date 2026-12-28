const pages = new Map([
  ["/", ["home", "中英文简历与个人网站"]],
  ["/templates", ["templates", "网站模板"]],
  ["/templates/classic", ["classic", "Classic 经典模板"]],
]);

export function brandPage(request: Request, url: URL, hrEnabled = false) {
  if (url.hostname !== "example-cv.com" || !["GET","HEAD"].includes(request.method)) return;
  const page = pages.get(url.pathname);
  if (!page) return;
  const [section, title] = page;
  const html = `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light"><meta name="referrer" content="no-referrer">
<title>${title} | EXAMPLE_CV</title>
<meta name="description" content="制作中英文简历和个人网站，展示项目与经历。Create your bilingual résumé and portfolio.">
<link rel="canonical" href="https://example-cv.com${url.pathname}">
<link rel="icon" href="/brand03/brand/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/brand03/assets/style.css">
</head><body data-edition="B" data-hr="${hrEnabled ? 'hr' : 'admin'}" data-page="${section}" data-root="/brand03/">
<noscript><a href="/demo">Classic · 查看完整示例</a></noscript>
<div id="app"></div><dialog aria-labelledby="modal-title"></dialog>
<script src="/brand03/assets/app.js"></script></body></html>`;
  return new Response(request.method === "HEAD" ? null : html, {headers: {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-cache",
    "content-security-policy": "default-src 'none'; style-src 'self'; img-src 'self' data:; script-src 'self'; form-action 'none'; base-uri 'none'",
  }});
}
