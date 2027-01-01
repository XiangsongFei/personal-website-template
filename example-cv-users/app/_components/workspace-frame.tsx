import type {ReactNode} from 'react';

// A rendering contract only. Each caller owns its data, routing and access.
export type WorkspaceKind='personal'|'enterprise'|'operations';
type Layout={kind:WorkspaceKind;children:ReactNode};
export function WorkspaceRail({kind,brand,label,children}:Layout&{brand:ReactNode;label:string}){
 return <aside className="dashboard-sidebar" data-workspace={kind==='personal'?undefined:kind}>
   {brand}
   <nav aria-label={label}>{children}</nav>
 </aside>
}
export function WorkspaceHeader({kind,children}:Layout){
 return <header className={kind==='personal'?'dashboard-header':'dashboard-header enterprise-top'}>
   {children}
 </header>
}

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

// Layout only. The active workspace supplies session-aware routing callbacks.
export function WorkspaceLanguage({label,locale,select}:{
  label:string; locale:'zh'|'en'; select:(lang:'zh'|'en')=>void;
}){
  return <div className="ui-locale-switch" role="group" aria-label={label}>
    <button className="dashboard-action dashboard-action-text" type="button" aria-pressed={locale==='zh'} onClick={()=>select('zh')}><span lang="zh">中文</span></button>
    <span aria-hidden="true">/</span>
    <button className="dashboard-action dashboard-action-text" type="button" aria-pressed={locale==='en'} onClick={()=>select('en')}><span lang="en">English</span></button>
  </div>;
}

export function WorkspacePreviewAction({label,open}:{label:string;open:()=>void}){
  return <div className="dashboard-preview-entry">
    <button type="button" className="dashboard-action dashboard-preview-button" aria-haspopup="dialog"
      aria-label={label} title={label} onClick={event=>{event.currentTarget.focus();open();}}>
      <DashboardIcon kind="preview"/><span>{label}</span>
    </button>
  </div>;
}

export function WorkspaceBreadcrumb({label,children}:{label:string;children:ReactNode}){
  return <span className="dashboard-breadcrumb"><span className="dashboard-breadcrumb-prefix">{label}<span aria-hidden="true"> / </span></span>{children}</span>;
}
