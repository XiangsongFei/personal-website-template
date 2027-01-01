import type {ReactNode} from 'react';
import {pageMetadata} from '../lib/page-metadata';
import {digest} from '../lib/config';
import {AiBrowserScope} from './_components/ai-browser-scope';
import {UiLocaleProvider, AccountShell} from './_components/ui-locale';
import {requestContext} from '../lib/context';
import './users.css';
import './dashboard.css';
export const dynamic = 'force-dynamic';
// A bare URL has no per-tab preference on the server. On a mismatch only,
// keep the translated shell out of the first frame until React commits the
// tab language. Fail open if storage, scripts or hydration are unavailable.
const tabPaint = `(() => {
  try {
    if (new URLSearchParams(location.search).has('lang')) return;
    const choice = sessionStorage.getItem('ecv-title');
    if (choice !== 'en' && choice !== 'zh') return;
    const language = choice === 'en' ? 'en' : 'zh-CN';
    if (document.documentElement.lang === language) return;
    // Identical bare requests in two tabs carry the same host cookie.
    // Correct a conflicting landing response once with an explicit language.
    // Never reissue an editor, account, preview, or creation request.
    if ((location.pathname === '/dashboard' || location.pathname === '/dashboard/') && (!location.search || location.search === '?personal=1') && navigator.onLine) {
      const target = new URL(location.href);
      target.searchParams.set('lang', choice);
      location.replace(target.href);
    }
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('body {visibility:hidden}');
    function release() {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== sheet);
      observer.disconnect();
      clearTimeout(timer);
    }
    const observer = new MutationObserver(() => {
      if (document.documentElement.lang === language) release();
    });
    const timer = setTimeout(release, 1800);
    observer.observe(document.documentElement, {attributes:true,attributeFilter:['lang']});
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  } catch (error) { console.warn('Tab language prepaint unavailable', error.name); }
})();`;
export default async function Layout({children}: {children: ReactNode}) {
  const context = requestContext.getStore();
  if(context?.pdfShareRecipient)return <html lang="zh-CN"><head><link rel="icon" href="data:,"/><title>Example CV · Résumé PDF</title>
    <meta name="robots" content="noindex,nofollow,noarchive"/></head>
    <body className="pdf-share-page"><UiLocaleProvider pageTitle="share">{children}</UiLocaleProvider></body></html>;
  const dashboard = context?.dashboard === true || (context?.accountWorkspace === true && !!context.user);
  const account=dashboard&&context?.ai==='owner'&&context.user?
    await digest('example-cv-users:ai-preferences:v1\0'+context.user.id):undefined;
  const meta=pageMetadata(context?.metadataPath??'',context?.titleLanguage??'zh',context?.previewPanel);
  const initialLocale=meta?context?.titleLanguage??'zh':'zh';
  return <html lang={initialLocale==='en'?'en':'zh-CN'}><head><link rel="icon" href="data:,"/>
    {meta && dashboard && <script>{tabPaint}</script>}
    <meta name="application-name" content="Example CV"/>
    {meta?<><title>{meta.title}</title><meta name="description" content={meta.description}/>
      <meta property="og:title" content={meta.title}/><meta property="og:description" content={meta.description}/>
      <meta name="twitter:card" content="summary"/><meta name="twitter:title" content={meta.title}/>
      <meta name="twitter:description" content={meta.description}/></>:<title>{dashboard ? 'Example CV · Dashboard' : 'Example CV · 账户'}</title>}
    <meta name="robots" content="noindex,nofollow"/></head>
    <body><UiLocaleProvider enterpriseLanding={context?.enterpriseWorkspace} initialLocale={initialLocale} pageTitle={dashboard ? 'dashboard' : 'account'}>{dashboard ? <AiBrowserScope account={account}>{children}</AiBrowserScope> : <AccountShell clearDraftOnEntry={!context?.accountWorkspace}>{children}</AccountShell>}</UiLocaleProvider></body></html>;
}
