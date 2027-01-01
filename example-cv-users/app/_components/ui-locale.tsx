'use client';
import {enterpriseEntry} from '../../lib/account/workspace-entry';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import {creationQuery} from '../../lib/account/creation';
import {leaveWorkspace} from './workspace-draft';
import { translate, type UiLocale } from '../../lib/account/messages';
import {usePathname} from 'vinext/shims/navigation';
import {pageMetadata,currentTitleLanguage,rememberTitleLanguage} from '../../lib/page-metadata';
export const UI_LOCALE_KEY = 'example-cv-users:locale';
const LocaleContext = createContext<{locale:UiLocale;setLocale:(next:UiLocale)=>void;t:(text:string)=>string}>({
  locale:'zh',setLocale:()=>{},t:text=>text,
});

// Each tab keeps its explicit choice. Local storage is only the default
// for tabs without an explicit language, never a second source for titles.
const noTabLanguage=()=>undefined;
// Keep workspace language choices separate
// from the personal landing hint when moving back and forward in one tab.
function workspaceKey(){
  const path=location.pathname;
  if(enterpriseEntry(location))return UI_LOCALE_KEY+'/dashboard/enterprise';
  if(path==='/dashboard/enterprise'||path==='/dashboard/management')return UI_LOCALE_KEY+path;
}
function tabLanguage(){
  const query=new URLSearchParams(location.search).get('lang');
  if(query==='zh'||query==='en')return query;
  try{
    const key=workspaceKey();
    const choice=key&&sessionStorage.getItem(key);
    if(choice==='zh'||choice==='en')return choice;
    const tab=sessionStorage.getItem('ecv-title');
    if(tab==='zh'||tab==='en')return tab;
  }catch{return undefined;}
}
function subscribeLanguage(listener:()=>void){
  const events=['popstate','pageshow','ecv:title-language','focus'];
  for(const event of events)window.addEventListener(event,listener);
  return ()=>{for(const event of events)window.removeEventListener(event,listener);};
}
export function UiLocaleProvider({ children, enterpriseLanding, initialLocale = 'zh', pageTitle = 'account' }: { children: ReactNode; enterpriseLanding?:boolean; initialLocale?: UiLocale; pageTitle?: 'account' | 'dashboard' | 'share' }) {
  // The Worker already selected enterprise content before SSR. Canonicalize
  // only that document so refreshing another tab cannot change this workspace.
  useLayoutEffect(()=>{
    if(!enterpriseLanding||!['/dashboard','/dashboard/'].includes(location.pathname))return;
    const lang=creationQuery(location.search).get('lang');
    history.replaceState(history.state,'','/dashboard/enterprise'+(lang?'?lang='+lang:''));
  },[enterpriseLanding]);
  const [preference, setLocaleState] = useState<UiLocale>(initialLocale);
  const path=usePathname();
  const tab=useSyncExternalStore(subscribeLanguage,tabLanguage,noTabLanguage);
  const locale=pageMetadata(path??'',preference)&&pageTitle!=='share'?(tab??preference):preference;
  useEffect(() => {
    try {
      const incoming = creationQuery(location.search).get('lang');
      const saved = incoming ?? tabLanguage() ?? window.sessionStorage.getItem(UI_LOCALE_KEY) ?? window.localStorage.getItem(UI_LOCALE_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Hydrate the client-only language preference after SSR.
      if (saved === 'zh' || saved === 'en') setLocaleState(saved);
      const key=workspaceKey();
      if(incoming)window.sessionStorage.setItem(key??UI_LOCALE_KEY,incoming);
      if (pageMetadata(location.pathname,initialLocale) && !tabLanguage()) {
        rememberTitleLanguage(saved==='en'||saved==='zh'?saved:initialLocale);
        window.dispatchEvent(new Event('ecv:title-language'));
      }
    } catch { /* A blocked preference store must not block the form. */ }
  }, [initialLocale]);
  useEffect(() => {
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
    function update(){
      const lang=locale;
      if(pageMetadata(location.pathname,lang))currentTitleLanguage(lang);
      const meta=pageMetadata(location.pathname,lang,new URLSearchParams(location.search).get('preview')??undefined,location.hash);
      document.title=meta?.title??(pageTitle==='share'?(locale==='zh'?'Example CV · 简历 PDF':'Example CV · Résumé PDF'):
        pageTitle==='dashboard'?(locale==='zh'?'EXAMPLE_CV · 工作区':'EXAMPLE_CV · Dashboard'):(locale==='zh'?'EXAMPLE_CV · 账户':'EXAMPLE_CV · Account'));
      if(!meta)return;
      document.querySelectorAll<HTMLMetaElement>('meta[property="og:title"],meta[name="twitter:title"]').forEach(node=>node.content=meta.title);
      document.querySelectorAll<HTMLMetaElement>('meta[name="description"],meta[property="og:description"],meta[name="twitter:description"]').forEach(node=>node.content=meta.description);
    }
    update();
    const events=['pageshow','focus','ecv:title-language','hashchange','popstate','examplecv:website-settings'];
    // Refresh the hint before the browser asks for the next document. Do not
    // intercept navigation, change destinations or transfer any account data.
    const hint=()=>{if(pageMetadata(location.pathname,locale))currentTitleLanguage(locale);};
    window.addEventListener('beforeunload',hint);
    document.addEventListener('visibilitychange',hint);
    for(const event of events)window.addEventListener(event,update);
    return ()=>{
      window.removeEventListener('beforeunload',hint);
      document.removeEventListener('visibilitychange',hint);
      for(const event of events)window.removeEventListener(event,update);
    };
  }, [locale,pageTitle,path]);
  const value = useMemo(() => ({ locale, t: (text: string) => translate(text, locale), setLocale: (next: UiLocale) => {
    if(pageTitle!=='share'&&pageMetadata(location.pathname,next)){
      rememberTitleLanguage(next,true);
      window.dispatchEvent(new Event('ecv:title-language'));
    }
    setLocaleState(next);
    const current = new URL(location.href);
    if(current.searchParams.has('lang')){
      current.searchParams.set('lang',next);
      history.replaceState(history.state,'',current);
    }
    try {
      const key=workspaceKey();
      if(key)window.sessionStorage.setItem(key,next);
      else window.sessionStorage.removeItem(UI_LOCALE_KEY);
    } catch { console.warn('Tab language storage unavailable'); }
    try { window.localStorage.setItem(UI_LOCALE_KEY, next); } catch { /* Best-effort presentation preference. */ }
  } }), [locale,pageTitle]);
  // Keep the same child tree: changing language must not remount forms or recovery effects.
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}
export function useUiLocale() { return useContext(LocaleContext); }
export function UiText({ text }: { text: string }) { return <>{useUiLocale().t(text)}</>; }
export function PageIntro({ title, description }: { title: string; description?: string }) {
  const { t } = useUiLocale();
  return <><h1>{t(title)}</h1>{description && <p className="account-description">{t(description)}</p>}</>;
}

function subscribeEntry(notify:()=>void){
  window.addEventListener('hashchange',notify);
  window.addEventListener('pageshow',notify);
  window.addEventListener('popstate',notify);
  return ()=>{
    window.removeEventListener('hashchange',notify);
    window.removeEventListener('pageshow',notify);
    window.removeEventListener('popstate',notify);
  };
}
export function useEnterpriseEntry(){
  const path=usePathname();
  const inBrowser=useSyncExternalStore(subscribeEntry,()=>enterpriseEntry(location),()=>false);
  return path==='/login/enterprise'||inBrowser;
}
export function RegistrationIntro() {
  const enterprise=useEnterpriseEntry();
  return <PageIntro title={enterprise?'企业账号注册':'创建你的账号'} description={enterprise?'注册后创建或加入企业。':'从一个账号开始，准备你的个人网站。'} />;
}
export function LoginIntro({ children }: { children: ReactNode }) {
  const enterprise=useEnterpriseEntry();
  const description=enterprise?'登录以进入企业工作台。':'登录以继续管理你的个人网站。';
  return <>
    <div className="login-heading">
      <div className="login-identity">
        <span className="login-symbol" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            {enterprise ? <>
              <rect x="3" y="7" width="18" height="13" rx="2"/>
              <path d="M8.5 7V5a1.5 1.5 0 0 1 1.5-1.5h4A1.5 1.5 0 0 1 15.5 5v2M3 12.5a27 27 0 0 0 18 0M12 12.5v3"/>
            </> : <>
              <circle cx="12" cy="8" r="3.6"/>
              <path d="M4.8 20v-1.1c0-3 3.3-4.9 7.2-4.9s7.2 1.9 7.2 4.9V20"/>
            </>}
          </svg>
        </span>
        <h1><UiText text={enterprise?'企业登录':'个人登录'}/></h1>
      </div>
      {children}
    </div>
    <p className="account-description"><UiText text={description}/></p>
  </>;
}

const subscribeReady = () => () => undefined;
export function useAccountReady() {
  return useSyncExternalStore(subscribeReady, () => true, () => false);
}

export function AccountShell({children, clearDraftOnEntry = true}: {children: ReactNode; clearDraftOnEntry?: boolean}) {
  const { locale, setLocale, t } = useUiLocale();
  const ready = useAccountReady();
  const enterprise=useEnterpriseEntry();
  const path=usePathname();
  const personalSignIn=path==='/login'||path==='/login/';
  useLayoutEffect(() => { if (clearDraftOnEntry) leaveWorkspace(); }, [clearDraftOnEntry]);
  return <main className="auth-screen"><section className="auth-content">
    <header className="auth-header">
      <a className="auth-brand" href={enterprise?'/login/enterprise?lang='+locale:'/'}><span>EXAMPLE_CV</span><span>{t(enterprise?'企业工作台':personalSignIn?'个人工作台':'账户中心')}</span></a>
      <div className="ui-locale-switch" role="group" aria-busy={!ready} aria-label={t('界面语言')}>
        <button type="button" disabled={!ready} aria-pressed={locale === 'zh'} onClick={() => setLocale('zh')}>中文</button>
        <span aria-hidden="true">|</span>
        <button type="button" disabled={!ready} aria-pressed={locale === 'en'} onClick={() => setLocale('en')}>English</button>
      </div>
    </header>
    {children}
  </section></main>;
}
