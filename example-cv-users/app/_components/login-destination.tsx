'use client';
import {useAccountReady,useEnterpriseEntry,useUiLocale} from './ui-locale';
import {origins} from '../../lib/workspace-origin';
import {personalChoice} from '../../lib/account/landing';
import {creationQuery} from '../../lib/account/creation';
import './login-destination.css';

export function LoginDestination(){
  const ready=useAccountReady(),business=useEnterpriseEntry();
  const {locale}=useUiLocale();
  const zh=locale==='zh';
  const params=new URLSearchParams(ready?location.search:'');
  if(ready && location.origin===origins.ops)return null;
  const personal=!business&&personalChoice(params);
  const start=ready&&location.origin===origins.hr?origins.personal:'';
  const create=creationQuery(params.toString()).has('create');
  return <nav className="login-destination" aria-label={zh?'选择工作台':'Choose workspace'}>
    <a aria-current={personal?'page':undefined} href={start+'/login?personal=1&lang='+locale+(create?'&create=classic':'')}>{zh?'个人登录':'Personal sign in'}</a>
    <a aria-current={business?'page':undefined} href={'/login/enterprise?lang='+locale}>{zh?'企业登录':'Enterprise sign in'}</a>
  </nav>;
}
