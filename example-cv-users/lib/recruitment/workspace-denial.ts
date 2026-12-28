// Static product copy only. Never interpolate a query, identity, reason from
// upstream, or a caller-supplied return URL into the denial document.
type Workspace = '/dashboard/management' | '/dashboard/enterprise';

export function workspaceDenial(
  request: Request,
  route: Workspace,
  denial: Response,
): Response {
  const dest = request.headers.get('sec-fetch-dest');
  const document = dest === 'document' || (!dest &&
    /(?:^|,)\s*text\/html\b/i.test(request.headers.get('accept') ?? ''));
  if (request.method !== 'GET' || !document || request.headers.has('rsc') ||
      request.headers.has('next-router-prefetch') ||
      (denial.status !== 403 && denial.status !== 503)) return denial;

  const temporary = denial.status === 503;
  const english = /^en\b/i.test(request.headers.get('accept-language') ?? '');
  const nonce = crypto.randomUUID();
  const headers = new Headers(denial.headers);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Content-Language', english ? 'en' : 'zh-CN');
  headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Content-Security-Policy',
    `default-src 'none'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
  headers.set('Vary', 'Accept, Accept-Language, Sec-Fetch-Dest, Cookie');
  const zh = temporary ? '暂时无法核实访问权限' : '当前账号无法访问此工作台';
  const en = temporary ? 'Access check unavailable' : 'Access to this workspace is restricted';
  const view = (isEn: boolean) => {
    const message = temporary
      ? (isEn ? 'Please try again in a moment, or return to your personal dashboard.'
        : '请稍后重试，或先返回个人工作台。')
      : (isEn ? 'You are signed in. This workspace is not available to your account.'
        : '你已登录，但没有此工作台的访问权限。');
    return `<section lang="${isEn ? 'en' : 'zh-CN'}">
      <h1>${isEn ? en : zh}</h1><p>${message}</p>
      <nav>${temporary ? `<a href="${route}">${isEn ? 'Try again' : '重新尝试'}</a>` : ''}
      <a href="/dashboard?personal=1">${isEn ? 'Personal dashboard' : '返回个人工作台'}</a></nav>
    </section>`;
  };
  const body = `<!doctype html><html lang="${english ? 'en' : 'zh-CN'}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${english ? en : zh} · Example CV</title>
<style nonce="${nonce}">
*{box-sizing:border-box}body{margin:0;color:#20372f;background:#f6f8f6;font:16px/1.6 system-ui,sans-serif}
main{max-width:36rem;margin:clamp(1rem,10vh,7rem) auto;padding:clamp(1rem,5vw,2rem);overflow-wrap:anywhere}
header,nav{display:flex;align-items:center;gap:.75rem;flex-wrap:wrap}
header{justify-content:space-between;border-bottom:1px solid #d7e1da;padding-bottom:1rem}
strong{font-size:.85rem;letter-spacing:.1em}small{color:#53665e}
h1{font-size:clamp(1.45rem,5vw,2rem);line-height:1.35;margin:2rem 0 .75rem}
p{margin:0 0 1.5rem;color:#465d53}a{display:inline-flex;align-items:center;justify-content:center;
min-height:44px;color:#2f5848;border-radius:7px;cursor:pointer;padding:.5rem .75rem}
nav a:first-child{background:#365d4e;color:white;text-decoration:none}
a:focus-visible{outline:3px solid #a26810;outline-offset:3px}
header a{text-decoration:none}
label:has(a:target) a,header:not(:has(a:target)) input:checked+label a{background:#e0ece5;font-weight:600}
main:has(#lang-en:target) section[lang=zh-CN],main:has(#lang-zh:target) section[lang=en],
main:not(:has(header a:target)):has(#en:checked) section[lang=zh-CN],
main:not(:has(header a:target)):has(#zh:checked) section[lang=en]{display:none}
@media(max-width:480px){nav a{width:100%}header a{padding:.5rem}header{gap:.35rem}}
</style></head><body><main><header><strong>EXAMPLE_CV</strong><small>${denial.status}</small>
<div><input hidden id="zh" type="radio" name="language" ${english ? '' : 'checked'}><label for="zh" lang="zh-CN"><a role="button" id="lang-zh" href="#lang-zh">中文</a></label>
<input hidden id="en" type="radio" name="language" ${english ? 'checked' : ''}><label for="en" lang="en"><a role="button" id="lang-en" href="#lang-en">English</a></label></div></header>
${view(false)}${view(true)}</main></body></html>`;
  return new Response(body, { status: denial.status, headers });
}
