'use client';
import {accountStep} from '../../lib/account/workspace-entry';
import {type ReactNode} from 'react';
import {continueAt} from '../../lib/account/creation';
import {useAccountReady,useUiLocale,useEnterpriseEntry} from './ui-locale';

export function CreationLink({href,children,className}:{href:string;children:ReactNode;className?:string}){
  const ready=useAccountReady();
  const business=useEnterpriseEntry();
  const {locale}=useUiLocale();
  const query=new URLSearchParams(ready?window.location.search:'');
  if(query.has('lang'))query.set('lang',locale);
  return <a className={className} href={business?accountStep(href,ready?location:{hash:'#enterprise',hostname:'',search:''},locale):continueAt(href,query.toString())}>{children}</a>;
}
