import type {ReactNode} from 'react';
import {pageMetadata} from '../lib/page-metadata';
import {digest} from '../lib/config';
import {AiBrowserScope} from './_components/ai-browser-scope';
import {UiLocaleProvider, AccountShell} from './_components/ui-locale';
import {requestContext} from '../lib/context';
import './users.css';
import './dashboard.css';
export const dynamic = 'force-dynamic';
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
    <meta name="application-name" content="Example CV"/>
    {meta?<><title>{meta.title}</title><meta name="description" content={meta.description}/>
      <meta property="og:title" content={meta.title}/><meta property="og:description" content={meta.description}/>
      <meta name="twitter:card" content="summary"/><meta name="twitter:title" content={meta.title}/>
      <meta name="twitter:description" content={meta.description}/></>:<title>{dashboard ? 'Example CV · Dashboard' : 'Example CV · 账户'}</title>}
    <meta name="robots" content="noindex,nofollow"/></head>
    <body><UiLocaleProvider initialLocale={initialLocale} pageTitle={dashboard ? 'dashboard' : 'account'}>{dashboard ? <AiBrowserScope account={account}>{children}</AiBrowserScope> : <AccountShell clearDraftOnEntry={!context?.accountWorkspace}>{children}</AccountShell>}</UiLocaleProvider></body></html>;
}
