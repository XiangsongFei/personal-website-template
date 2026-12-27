'use client';
import {useEffect, useRef, useState, type ReactNode} from 'react';
import {InboxLink} from '../dashboard/notifications/link';
import {WorkspaceLink} from './workspace-link';
import {usePreviewCapabilities,useAiMode,useShareNavigation,useWorkspaceAppearance,useWorkspaceScope,useWorkspaceSnapshot,useWorkspaceTitles} from './workspace-draft';
import {useUiLocale} from './ui-locale';
import {WebsiteSettingsPreview,type SettingsPreview} from './website-settings-preview';
import {useWebsiteSettingsNavigation} from './website-settings-navigation';
import type {PreviewPanel} from '../../lib/context';

import {moduleFromHash, type EditorModule, type LocalDraft} from '../../lib/editor/draft';
import {customSectionTitle} from '../../lib/editor/site-text';
import {selectEditorSection} from './editor-section-history';
import {siteStatusTitle, type SiteViewModel} from '../../lib/site/model';

export type DashboardSection = 'recruitment' | 'platform' | 'agent' | 'matching' | 'notifications' | 'enterprise' | 'privacy' | 'overview' | 'website' | 'files' | 'shares' | 'history' | 'ai' | 'account' | 'password' | 'publish' | 'site-settings' | EditorModule;

type NavHref = '/dashboard/recruitment#dashboard-main' | '/dashboard' | '/account' | '/change-password' | '/dashboard/website' | '/dashboard/files' | '/dashboard/shares' | '/dashboard/history' | '/dashboard/ai' | '/dashboard/editor?preview=publication' | '/dashboard/editor?preview=appearance' | `/dashboard/editor#${EditorModule}`;
type NavLabel = {id: string; zh: string; en: string};
type NavItem = NavLabel & {href?: NavHref; children?: (NavLabel & {href: NavHref})[]};
const navigation: {id: string; zh: string; en: string; items: NavItem[]}[] = [
  {id: 'workspace', zh: '工作台', en: 'Workspace', items: [
    {id: 'overview', zh: '概览', en: 'Overview', href: '/dashboard'},
    {id: 'website', zh: '我的网站', en: 'My website', href: '/dashboard/website'},
    {id: 'recruitment', zh: '求职与招聘', en: 'Careers and hiring', href: '/dashboard/recruitment#dashboard-main'},
  ]},
  {id: 'resume', zh: '个人简历', en: 'Resume', items: [
    {id: 'profile', zh: '个人资料', en: 'Profile', href: '/dashboard/editor#profile'},
    {id: 'introduction', zh: '个人介绍', en: 'Introduction', href: '/dashboard/editor#introduction'},
    {id: 'education', zh: '教育经历', en: 'Education', href: '/dashboard/editor#education'},
    {id: 'experience', zh: '工作经历', en: 'Experience', href: '/dashboard/editor#experience'},
    {id: 'projects', zh: '项目经历', en: 'Projects', href: '/dashboard/editor#projects'},
    {id: 'skills', zh: '技能', en: 'Skills', href: '/dashboard/editor#skills'},
    {id: 'awards', zh: '荣誉奖项', en: 'Awards', href: '/dashboard/editor#awards'},
    {id: 'contact', zh: '联系与链接', en: 'Contact & links', href: '/dashboard/editor#contact'},
  ]},
  {id: 'tools', zh: '工具与发布', en: 'Tools & publishing', items: [
    {id: 'files', zh: '文件管理', en: 'File management'},
    {id: 'shares', zh: '简历分享', en: 'Résumé sharing', href: '/dashboard/shares'},
    {id: 'history', zh: '历史记录', en: 'History', href: '/dashboard/history'},
    {id: 'ai', zh: 'AI 助手', en: 'AI assistant'},
    {id: 'publish', zh: '预览与发布', en: 'Preview & publish', href:'/dashboard/editor?preview=publication'},
  ]},
  {id: 'settings', zh: '账户与设置', en: 'Account & settings', items: [
    {id: 'account', zh: '账户与安全', en: 'Account & security', href: '/account', children: [
      {id: 'password', zh: '修改密码', en: 'Change password', href: '/change-password'},
    ]},
    {id: 'privacy', zh: '求职与隐私', en: 'Career & privacy'},
    {id: 'site-settings', zh: '网站设置', en: 'Website settings', href:'/dashboard/editor?preview=appearance'},
  ]},
];
const resumeNavigation = navigation.find(group => group.id === 'resume')?.items ?? [];
const shortcuts = [
  ['profile', '基本信息与头像', 'Personal details and photo'],
  ['introduction', '个人简介与职业方向', 'Introduction and career focus'],
  ['education', '院校、学位与课程', 'Schools, degrees and courses'],
  ['experience', '工作与实习经历', 'Work and internships'],
  ['projects', '项目、方法与成果', 'Projects, methods and outcomes'],
  ['skills', '技能分组与熟练度', 'Skill groups and proficiency'],
  ['awards', '荣誉与获奖经历', 'Honors and recognitions'],
  ['contact', '联系方式、链接与网站文字', 'Contact details, links and site text'],
] as const;

export function DashboardIcon({kind}: {kind: string}) {
  const paths: Record<string, string> = {
    workspace: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    resume: 'M6 3h9l3 3v15H6z M9 10h6 M9 14h6 M9 18h4',
    tools: 'M4 7h16v14H4z M9 7V3h6v4 M4 12h16 M10 12v3h4v-3',
    settings: 'M12 3v3 M12 18v3 M3 12h3 M18 12h3 M5.6 5.6l2.1 2.1 M16.3 16.3l2.1 2.1 M5.6 18.4l2.1-2.1 M16.3 7.7l2.1-2.1 M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
    account: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M4 21v-2a8 8 0 0 1 16 0v2',
    website: 'M3 4h18v16H3z M3 9h18 M7 6.5h.01 M10 6.5h.01',
    preview: 'M3 4h18v13H3z M12 17v4 M8 21h8',
    ai: 'M12 3l2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z',
    chevron: 'M8 10l4 4 4-4',
    'chevron-right': 'M10 6l6 6-6 6',
    menu: 'M4 6h16 M4 12h16 M4 18h16',
    close: 'M6 6l12 12 M6 18L18 6',
    arrow: 'M4 12h16 M14 6l6 6-6 6',
    profile: 'M3 5h18v14H3z M7 10h.01 M5 16a2 2 0 0 1 4 0 M12 10h6 M12 14h6',
    introduction: 'M5 4h14v16H5z M8 8h8 M8 12h8 M8 16h5',
    education: 'M2 9l10-5 10 5-10 5z M6 11v5q6 5 12 0v-5 M22 9v6',
    experience: 'M3 7h18v13H3z M9 7V4h6v3 M3 12h18 M10 11h4v3h-4z',
    projects: 'M3 5h7l2 2h9v12H3z',
    skills: 'M5 5h14 M5 12h14 M5 19h14 M9 3v4 M15 10v4 M11 17v4',
    awards: 'M17 9a5 5 0 1 1-10 0 5 5 0 0 1 10 0 M8 13l-2 7 6-2 6 2-2-7',
    contact: 'M3 5h18v14H3z M3 6l9 7 9-7',
    lock: 'M5 10h14v11H5z M8 10V7a4 4 0 1 1 8 0v3 M12 14v3',
    logout: 'M10 4H4v16h6 M8 12h13 M17 8l4 4-4 4',
    session: 'M3 4h18v13H3z M8 21h8 M12 17v4 M8 10l3 3 5-5',
  };
  return <svg className="dashboard-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={paths[kind]}/></svg>;
}

export function UnsavedDot() {
  const {locale} = useUiLocale();
  const label = locale === 'zh' ? '有未保存的修改' : 'Unsaved changes';
  return <span className="dashboard-dirty-dot" data-unsaved-dot title={label}><span className="dashboard-visually-hidden"> · {label}</span></span>;
}

function DashboardNavigation({onNavigate,onPreview,onEditorNavigate,onSettings,section,draft,dirtyModules,fileNavigation}: {
  onNavigate?: () => void; onEditorNavigate?:()=>void; onSettings?:()=>void; onPreview?:(panel:PreviewPanel)=>void; section: DashboardSection; draft?: LocalDraft; dirtyModules: readonly EditorModule[]; fileNavigation?:boolean;
}) {
  const {locale} = useUiLocale();
  const shares=useShareNavigation();
  const {textRehearsal,talent,recruitment}=usePreviewCapabilities();
  const ai=useAiMode();
  const inEditor = section !== 'recruitment' && section !== 'platform' && section !== 'agent' && section !== 'matching' && section !== 'notifications' && section !== 'enterprise' && section !== 'privacy' && section !== 'ai' && section !== 'shares' && section !== 'overview' && section !== 'website' && section !== 'files' && section !== 'history' && section !== 'account' && section !== 'password';

  return <>
    {navigation.map(group => <details className="dashboard-nav-group" key={group.id} open>
      <summary><DashboardIcon kind={group.id}/><span>{locale === 'zh' ? group.zh : group.en}</span><DashboardIcon kind="chevron"/></summary>
      <ul>{group.items.map(item => {
        if(item.id==='recruitment'&&!recruitment||item.id==='privacy'&&recruitment&&!talent)return null;
        if(item.id==='shares'&&!shares||item.id==='files'&&textRehearsal==='owner')return null;
        const href=item.id==='privacy'&&talent?'/dashboard/talent':item.id==='publish'&&textRehearsal&&textRehearsal!=='owner'?'/dashboard/website#release-title':item.id==='files'&&fileNavigation?'/dashboard/files':item.id==='ai'&&ai!=='closed'?'/dashboard/ai':item.href;
        const childActive = item.children?.some(child => child.id === section);
        const custom = customSectionTitle(draft, item.id, locale);
        const unsaved = dirtyModules.some(module => module === item.id ||
          (item.id === 'contact' && (module === 'links' || module === 'site-text')));
        const sameEditor = inEditor && !(textRehearsal==='owner'&&section==='publish') && href?.startsWith('/dashboard/editor#');
        const NavigationLink = sameEditor ? 'a' : WorkspaceLink;
        return <li key={item.id}>
          {href ? <NavigationLink className={`dashboard-nav-item${item.id === section ? ' dashboard-nav-current' : childActive ? ' dashboard-nav-parent' : ''}`} href={sameEditor ? href.slice('/dashboard/editor'.length) : href} aria-current={item.id === section ? 'page' : undefined} onClick={event => {
            if (sameEditor && !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
              const target = moduleFromHash(event.currentTarget.hash);
              if (target && selectEditorSection(target)) {
                event.preventDefault();
                onEditorNavigate?.();
              }
            }
            if((item.id==='publish'&&!textRehearsal&&onPreview||item.id==='site-settings'&&onSettings)&&!event.defaultPrevented&&event.button===0&&
              !event.metaKey&&!event.ctrlKey&&!event.altKey&&!event.shiftKey){
              event.preventDefault();
              if(item.id==='publish')onPreview?.('publication');
              else {event.currentTarget.focus();onSettings?.();}
            }
            onNavigate?.();
          }}>{item.id==='privacy'&&talent?(locale==='zh'?'求职与人才库':'Talent pool'):custom ? <span className="dashboard-custom-label" title={custom}>{custom}</span> : item.id==='publish'&&textRehearsal==='memory'?(locale==='zh'?'发布模拟':'Simulate publishing'):item[locale]}{unsaved && <UnsavedDot/>}</NavigationLink>
            : <span className="dashboard-nav-item dashboard-nav-disabled" aria-disabled="true">{item.id === 'ai' && <DashboardIcon kind="ai"/>}{item[locale]}</span>}
          {item.children && (item.id === section || childActive) && <ul className="dashboard-nav-children">
            {item.children.map(child => <li key={child.id}><WorkspaceLink className={`dashboard-nav-item${child.id === section ? ' dashboard-nav-current' : ''}`}
              href={child.href} aria-current={child.id === section ? 'page' : undefined} onClick={onNavigate}>{child[locale]}</WorkspaceLink></li>)}
          </ul>}
        </li>;
      })}</ul>
    </details>)}
  </>;
}

export function DashboardShell({children,section:originSection='overview',editorDraft,onPreview,onEditorNavigate,fileNavigation,initialSettings=false,settingsPreview}: {
  children: ReactNode; section?: DashboardSection; fileNavigation?:boolean; onEditorNavigate?:()=>void; editorDraft?: LocalDraft; onPreview?:(panel:PreviewPanel)=>void;
  initialSettings?:boolean;
  settingsPreview?:SettingsPreview;
}) {
  const {locale, setLocale} = useUiLocale();
  const scope=useWorkspaceScope();
  const workspace = useWorkspaceSnapshot();
  // Account pages may immediately revoke this session. Fetching editor
  // metadata here races logout and can reload /account mid-navigation.
  const accountPage=originSection==='account'||originSection==='password';
  const workspaceTitles = useWorkspaceTitles(!editorDraft&&!accountPage);
  const settings=useWebsiteSettingsNavigation(scope,initialSettings);
  const [appearance,setAppearance]=useWorkspaceAppearance(!accountPage||settings.open);
  const section=settings.open?'site-settings':originSection;

  const draft = editorDraft ?? workspaceTitles;
  const dirtyModules = workspace?.dirtyModules ?? [];
  const text = (zh: string, en: string) => locale === 'zh' ? zh : en;
  const custom = customSectionTitle(draft, section, locale);
  const sectionLabel = section === 'recruitment'?text('求职与招聘','Careers and hiring'):section === 'platform'?text('套餐与服务','Plans and support'): section === 'agent'?text('招聘助手','Recruiting assistant'): section === 'matching'?text('岗位对照','Job comparison'):section === 'notifications'?text('联系通知','Contact inbox'):section === 'enterprise'?text('企业工作台','Enterprise'): section === 'privacy' ? text('求职与人才库','Talent pool') : section === 'password' ? text('修改密码', 'Change password')
    : navigation.flatMap(group => group.items).find(item => item.id === section)?.[locale];
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    // Never reveal a restored private page without a fresh server session check.
    const hide = () => { if (root.current) root.current.hidden = true; };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) { hide(); location.reload(); } };
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', restore);
    return () => { window.removeEventListener('pagehide', hide); window.removeEventListener('pageshow', restore); };
  }, []);
  useEffect(() => {
    const dashboard=root.current;
    if(!dashboard)return;
    const html=document.documentElement;
    function setModality(value:'keyboard'|'pointer') {
      dashboard!.dataset.inputModality=value;
      html.dataset.dashboardInputModality=value;
    }
    const pointerModality=()=>setModality('pointer');
    const keyboardModality = (event: KeyboardEvent) => {
      const target = event.target;
      const activating = (event.key === 'Enter' || event.key === ' ') && target instanceof HTMLElement &&
        target.closest('button, a, summary, select');
      if (['Tab','Escape','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End'].includes(event.key)||activating)
        setModality('keyboard');
    };
    document.addEventListener('pointerdown',pointerModality,true);
    document.addEventListener('keydown', keyboardModality, true);
    return () => {
      document.removeEventListener('pointerdown',pointerModality,true);
      document.removeEventListener('keydown', keyboardModality, true);
      delete html.dataset.dashboardInputModality;
    };
  }, []);
  useEffect(()=>{
    const dashboard=root.current;
    if(!dashboard)return;
    const escape=(event:KeyboardEvent)=>{
      if(event.key==='Escape'&&open&&!event.defaultPrevented&&!dashboard.querySelector('.site-preview-dialog[open]')){event.preventDefault();setOpen(false);toggle.current?.focus();}
    };
    dashboard.addEventListener('keydown',escape);
    return ()=>{
      dashboard.removeEventListener('keydown',escape);
    };
  },[open]);
  const closeNavigation = () => { setOpen(false); main.current?.focus(); };
  return <div className="dashboard" ref={root} data-settings-ready={settings.ready?'':undefined}>
    <a className="dashboard-skip" href="#dashboard-main" onClick={event=>{
      if(!main.current||event.defaultPrevented||event.button!==0||event.ctrlKey||event.altKey||event.metaKey||event.shiftKey)return;
      // Keep in-page keyboard navigation local. A routed hash change can
      // replace the editor and return focus to the document body.
      event.preventDefault();
      closeNavigation();
      window.scrollTo({top:0,behavior:'instant'});
    }}>{text('跳至主要内容', 'Skip to main content')}</a>
    <aside className="dashboard-sidebar">
      <WorkspaceLink className="dashboard-brand" href="/dashboard"><strong>EXAMPLE_CV</strong><span>{text('个人工作台', 'Personal workspace')}</span></WorkspaceLink>
      <nav aria-label={text('工作台导航', 'Workspace navigation')}><DashboardNavigation fileNavigation={fileNavigation} onPreview={onPreview} onEditorNavigate={onEditorNavigate} onSettings={scope?settings.show:undefined} section={section} draft={draft} dirtyModules={dirtyModules}/></nav>
    </aside>
    <div className="dashboard-body">
      <header className="dashboard-header">
        <div className="dashboard-header-location">
          <button className="dashboard-menu-toggle dashboard-action dashboard-action-icon" ref={toggle} type="button" aria-label={text(open ? '关闭导航' : '打开导航', open ? 'Close navigation' : 'Open navigation')} aria-expanded={open} aria-controls="dashboard-mobile-navigation" onClick={event => {
            event.currentTarget.focus();
            setOpen(!open);
          }}><DashboardIcon kind={open ? 'close' : 'menu'}/></button>
          <WorkspaceLink className="dashboard-mobile-brand" href="/dashboard">EXAMPLE_CV</WorkspaceLink>
          <span className="dashboard-breadcrumb"><span className="dashboard-breadcrumb-prefix">{text('工作台', 'Workspace')}<span aria-hidden="true"> / </span></span>{section === 'password' && <><WorkspaceLink href="/account">{text('账户与安全', 'Account & security')}</WorkspaceLink><span aria-hidden="true"> / </span></>}{custom ? <span className="dashboard-custom-label" title={custom}>{custom}</span> : sectionLabel}</span>
        </div>
        <div className="dashboard-header-actions">
          {onPreview && section!=='publish' && <div className="dashboard-preview-entry">
            <button type="button" className="dashboard-action dashboard-preview-button" aria-haspopup="dialog"
              aria-label={text('完整预览','Full preview')} title={text('完整预览','Full preview')}
              onClick={event=>{event.currentTarget.focus();onPreview('preview');}}>
              <DashboardIcon kind="preview"/><span>{text('完整预览','Full preview')}</span>
            </button>
          </div>}
          <div className="ui-locale-switch" role="group" aria-label={text('界面语言', 'Interface language')}>
            <button className="dashboard-action dashboard-action-text" type="button" aria-pressed={locale === 'zh'} onClick={() => setLocale('zh')}><span lang="zh">中文</span></button><span aria-hidden="true">/</span>
            <button className="dashboard-action dashboard-action-text" type="button" aria-pressed={locale === 'en'} onClick={() => setLocale('en')}><span lang="en">English</span></button>
          </div>
          <WorkspaceLink className="dashboard-account-link dashboard-action dashboard-action-icon" href="/account" aria-label={text('账户与安全', 'Account & security')}><DashboardIcon kind="account"/><span>{text('账户', 'Account')}</span></WorkspaceLink>
        </div>
      </header>
      <nav className="dashboard-mobile-navigation" id="dashboard-mobile-navigation" hidden={!open} aria-label={text('移动端工作台导航', 'Mobile workspace navigation')}><DashboardNavigation fileNavigation={fileNavigation} onPreview={onPreview} onEditorNavigate={onEditorNavigate} onSettings={scope?settings.show:undefined} section={section} draft={draft} dirtyModules={dirtyModules} onNavigate={closeNavigation}/></nav>
      <main className="dashboard-main" id="dashboard-main" ref={main} tabIndex={-1}>
        {children}
      </main>
    </div>
    {scope&&settings.open&&<WebsiteSettingsPreview key={scope} scope={scope} editorDraft={editorDraft} editorPreview={settingsPreview}
      appearance={appearance} onAppearance={setAppearance} onClose={settings.close}/>}
  </div>;
}

export function Dashboard({managementDuty,recruitment,site,fileNavigation,savedPreview,productText,enterprise,inboxScope,agent,platform,matching}: {managementDuty?:'review'|'operations';recruitment?:boolean;platform?:boolean;agent?:boolean;matching?:boolean;inboxScope?:string;enterprise?:boolean;site: SiteViewModel;fileNavigation?:boolean;savedPreview?:boolean;productText?:boolean}) {
  const {locale} = useUiLocale();
  const draft=useWorkspaceTitles();
  const shares = useShareNavigation();
  const {textRehearsal,recruitment:canRecruit}=usePreviewCapabilities();
  const ai = useAiMode();
  const text = (zh: string, en: string) => locale === 'zh' ? zh : en;
  const tools = [
    {icon:'projects', label:text('文件管理', 'File management'), href:fileNavigation ? '/dashboard/files' : undefined},
    {icon:'contact', label:text('简历分享', 'Résumé sharing'), href:shares ? '/dashboard/shares' : undefined},
    {icon:'introduction', label:text('历史记录', 'History'), href:'/dashboard/history'},
    {icon:'ai', label:text('AI 助手', 'AI assistant'), href:ai !== 'closed' ? '/dashboard/ai' : undefined},
    {icon:'preview', label:text('完整预览', 'Full preview'), href:'/dashboard/editor?preview=1'},
    {icon:'preview', label:text('预览已保存的简历', 'Preview saved résumé'),
      href:savedPreview && site.source==='trusted-service' && (site.state==='private'||site.state==='ready')
        ? '/dashboard/editor?preview=saved' : undefined},
    {icon:'website', label:textRehearsal==='memory'?text('发布模拟','Simulate publishing'):text('预览与发布', 'Preview & publish'), href:textRehearsal&&textRehearsal!=='owner'?'/dashboard/website#release-title':'/dashboard/editor?preview=publication'},
  ];
  return <DashboardShell fileNavigation={fileNavigation}>
    <section className="dashboard-intro dashboard-overview-intro" id="overview">
      <div><h1>{text('我的工作台', 'My workspace')}</h1>
        <p>{text('编辑简历，管理你的个人网站与账户。', 'Edit your resume and manage your personal website and account.')}</p></div>
      <WorkspaceLink className="dashboard-action dashboard-action-primary" href="/dashboard/editor#profile">{text('继续编辑', 'Continue editing')}<DashboardIcon kind="arrow"/></WorkspaceLink>
    </section>
    {managementDuty && <a className="dashboard-action" href="/dashboard/management">
      {managementDuty === 'review' ? text('企业认证审核', 'Organization review') : text('运营工单处理', 'Operations desk')} →
    </a>}
    {platform&&<a className="dashboard-action" href="/dashboard/platform">{text("套餐与服务","Plans and support")} →</a>}
    {agent&&<a className="dashboard-action" href="/dashboard/agent">{text('招聘助手','Recruiting assistant')} →</a>}
    {matching&&<a className="dashboard-action" href="/dashboard/matching">{text('岗位对照','Job comparison')} →</a>}
    {inboxScope&&<InboxLink scope={inboxScope}/>}
    {enterprise&&<a className="dashboard-action dashboard-action-primary" href="/dashboard/enterprise">{text('进入企业工作台','Enterprise workspace')} →</a>}
    <div className={recruitment&&canRecruit?'dashboard-overview-status dashboard-destinations':'dashboard-overview-status'}>
      <section aria-labelledby="dashboard-website-title">
        <div className="dashboard-overview-label"><DashboardIcon kind="website"/><div>
          <h2 id="dashboard-website-title">{text('我的网站', 'My website')}</h2>
          <p>{siteStatusTitle(site, locale)}</p>
          <p>{productText&&site.state!=='private'&&site.state!=='ready'
            ? text('你已登录，但私人工作区尚未确认。请先刷新工作台核对。若仍无法保存，请用密码重新登录。',
              'You are signed in. Refresh the dashboard to check your private workspace. If saving is still unavailable, sign in again with your password.')
            : (textRehearsal==='managed'||textRehearsal==='owner')?text('用已保存的资料生成私人预览，再确认网址和公开范围。','Generate a private preview from saved details, then review the address and visibility.')
            : site.state === 'ready' ? text('在网站页核对公开地址。', 'Check the public address on your website page.') :
            site.state === 'private' ? (site.creationEnabled ?
              text('你现在可以编辑和预览简历。准备好后可在网站页激活。', 'You can edit and preview your resume now. Activate your website when you are ready.') :
              text('网站激活暂未开放。你仍可编辑和预览简历。', 'Website activation is currently unavailable. You can still edit and preview your resume.')) :
              text('暂无可核对的公开地址。', 'No verified public address is available here.')}</p>
        </div></div>
        <WorkspaceLink className="dashboard-action dashboard-action-text" href="/dashboard/website">{(textRehearsal==='managed'||textRehearsal==='owner')?text('生成与管理网站','Create and manage site'):site.state === 'private' && site.creationEnabled ?
          text('激活网站', 'Activate website') : text('查看网站状态', 'View website status')}<DashboardIcon kind="arrow"/></WorkspaceLink>
      </section>
      {recruitment&&canRecruit&&<section aria-labelledby="dashboard-careers-title">
        <div className="dashboard-overview-label"><DashboardIcon kind="experience"/><div>
          <h2 id="dashboard-careers-title">{text('求职与招聘','Careers and hiring')}</h2>
          <p>{text('选择企业可见的资料，管理联系意向，或申请企业身份。','Choose what teams can see, manage requests or apply for organization access.')}</p>
        </div></div>
        <WorkspaceLink className="dashboard-action dashboard-action-primary" href="/dashboard/recruitment">{text('进入求职与招聘','Open careers and hiring')}<DashboardIcon kind="arrow"/></WorkspaceLink>
      </section>}
    </div>
    <section className="dashboard-content" aria-labelledby="dashboard-content-title" aria-describedby="dashboard-availability">
      <div className="dashboard-section-heading">
        <div><h2 id="dashboard-content-title">{text('个人简历', 'Your resume')}</h2>
          <p id="dashboard-availability">{text('选择一个栏目继续编辑。', 'Choose a section to edit.')}</p></div>
      </div>
      <ul className="dashboard-shortcuts">{shortcuts.map(([module, zhDescription, enDescription]) => {
        const item = resumeNavigation.find(item => item.id === module);
        const label=customSectionTitle(draft,module,locale)??item?.[locale];
        return <li key={module}><WorkspaceLink href={`/dashboard/editor#${module}`}>
          <DashboardIcon kind={module}/><div><h3>{label}</h3><p>{text(zhDescription, enDescription)}</p></div>
        </WorkspaceLink></li>;
      })}</ul>
    </section>
    <section className="dashboard-content" aria-labelledby="dashboard-tools-title">
      <div className="dashboard-section-heading"><h2 id="dashboard-tools-title">{text('常用工具', 'Tools')}</h2></div>
      <ul className="dashboard-shortcuts dashboard-tool-shortcuts">{tools.map(tool => tool.href &&
        <li key={tool.href}><WorkspaceLink href={tool.href}><DashboardIcon kind={tool.icon}/><span>{tool.label}</span></WorkspaceLink></li>
      )}</ul>
    </section>
    <section className="dashboard-account" aria-labelledby="dashboard-account-title">
      <div className="dashboard-overview-label"><DashboardIcon kind="account"/><div>
        <h2 id="dashboard-account-title">{text('账户与安全', 'Account & security')}</h2>
        <p>{text('查看登录状态与管理密码。', 'Check your session and manage your password.')}</p>
      </div></div>
      <WorkspaceLink className="dashboard-action dashboard-action-text" href="/account">{text('管理账户', 'Manage account')}<DashboardIcon kind="arrow"/></WorkspaceLink>
    </section>
  </DashboardShell>;
}
