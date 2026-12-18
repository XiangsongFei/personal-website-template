import type {ReactNode} from 'react';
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
  return <html lang="zh-CN"><head><link rel="icon" href="data:,"/><title>{dashboard ? 'Example CV · Dashboard' : 'Example CV · 账户'}</title>
    <meta name="robots" content="noindex,nofollow"/></head>
    <body><UiLocaleProvider pageTitle={dashboard ? 'dashboard' : 'account'}>{dashboard ? <AiBrowserScope account={account}>{children}</AiBrowserScope> : <AccountShell clearDraftOnEntry={!context?.accountWorkspace}>{children}</AccountShell>}</UiLocaleProvider></body></html>;
}
