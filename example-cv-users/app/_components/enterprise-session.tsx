'use client';
import {useEffect,useState} from 'react';
import {personalChoice} from '../../lib/account/landing';
import {useAccountReady,useEnterpriseEntry,useUiLocale} from './ui-locale';

// Never redirect during a recovery or when switching accounts. The protected
// destination verifies the session and signed workspace access on every visit.
export function EnterpriseSession(){
  const entry=useEnterpriseEntry();
  const ready=useAccountReady();
  return entry||ready&&personalChoice(new URLSearchParams(location.search))?<Continuation enterprise={entry}/>:null;
}
function Continuation({enterprise}:{enterprise:boolean}){
  const {locale}=useUiLocale();
  const [active,show]=useState(false);
  useEffect(()=>{
    const c=new AbortController();
    async function check(){
      try{
        const response=await fetch('/api/account/session',{cache:'no-store',credentials:'same-origin',redirect:'error',signal:c.signal});
        if(response.status===401||response.status===403)return;
        if(!response.ok)throw Error('Session unavailable');
        const result=await response.json() as {ok?:boolean;code?:string};
        if(!c.signal.aborted)show(result.ok===true&&result.code==='signedIn');
      }catch{
        if(!c.signal.aborted)console.warn('Enterprise session could not be confirmed');
      }
    }
    void check();
    return ()=>c.abort();
  },[]);
  if(active&&!enterprise)return <a className="text-link" href={'/dashboard?personal=1&lang='+locale}>
    {locale==='zh'?'使用当前账号进入个人工作台':'Continue to personal workspace'}
  </a>;
  return active?<a className="text-link" href={'/dashboard/enterprise?lang='+locale}>
    {locale==='zh'?'使用当前账号进入企业工作台':'Continue with the signed-in account'}
  </a>:null;
}
