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
