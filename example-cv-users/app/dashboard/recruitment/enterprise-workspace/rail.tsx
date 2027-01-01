'use client';
import {createContext,useContext,useSyncExternalStore,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {WorkspaceRail} from '../../../_components/workspace-frame';
import {useUiLocale} from '../../../_components/ui-locale';
import {useText} from '../../talent/shared';
import {discard} from './model';

export const RailTarget=createContext<HTMLElement|null>(null);
const wide=()=>matchMedia('(min-width:801px)').matches;
function subscribe(update:()=>void){
 const media=matchMedia('(min-width:801px)');
 media.addEventListener('change',update);
 return ()=>media.removeEventListener('change',update);
}
export function OrganizationRail({name,children,compact}:{name:string;children:ReactNode;compact?:ReactNode}){
 const target=useContext(RailTarget),desktop=useSyncExternalStore(subscribe,wide,()=>false);
 const {locale}=useUiLocale(),t=useText();
 if(!desktop||!target)return <>{compact}</>;
 return createPortal(<WorkspaceRail kind="enterprise" label={t('企业功能','Organization tools')}
   brand={<a className="dashboard-brand" href={'/dashboard/enterprise?lang='+locale}
    onClick={event=>{if(!discard(t))event.preventDefault()}}>
    <strong>EXAMPLE_CV</strong>
    <span>{t('企业工作台','Enterprise workspace')}</span>
    <b title={name}>{name}</b>
   </a>}>{children}</WorkspaceRail>,target)
}
