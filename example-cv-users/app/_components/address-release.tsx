'use client';

import {useEffect,useRef,useState} from 'react';
import {useUiLocale} from './ui-locale';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto';
import {addressPath} from '../../lib/publication/text-review';
import {checkedReleaseReceipt,type ReleaseStatus,type ReleaseChoice} from '../../lib/publication/address-release';

type Props={scope:string;siteId:string;info:ReleaseStatus;disabled:boolean;reload:()=>Promise<void>};
type Pending={action:'release'|'cancel';command:ReleaseChoice};

// Keyed by the server version. A change of site, address or revision always
// discards an open confirmation. No user-controlled wall clock sets the deadline.
export function AddressRelease({scope,siteId,info,disabled,reload}:Props){
 const {locale}=useUiLocale();
 const t=(zh:string,en:string)=>locale==='zh'?zh:en;
 const [open,show]=useState(false),[typed,type]=useState(''),[accept,check]=useState(false);
 const [sending,busy]=useState(false),[pending,preserve]=useState<Pending>();
 const [error,setError]=useState<'changed'|'unknown'>();
 const lock=useRef(false),active=useRef(true);
 useEffect(()=>{active.current=true;return ()=>{active.current=false;};},[]);
 const locked=sending||disabled;
 const undo=info.state==='recovering';
 const title=undo?t('取消释放','Cancel release'):t('释放网址','Release address');
 async function submit(item:Pending){
  if(locked||lock.current)return;
  lock.current=true;busy(true);setError(undefined);preserve(item);
  try{
    const response=await fetch(addressPath,{method:'POST',cache:'no-store',credentials:'same-origin',
     headers:{[workspaceScopeHeader]:scope,'Content-Type':'application/json'},redirect:'error',
     signal:AbortSignal.timeout(15000),body:JSON.stringify({siteId,...item})});
    if(response.headers.get(workspaceScopeHeader)!==scope)throw Error('WORKSPACE_CHANGED');
    if(response.status===409||response.status===403){
      if(active.current){setError('changed');preserve(undefined);show(false);check(false);type('');}
      return;
    }
    if(response.status!==200)throw Error('UNKNOWN');
    checkedReleaseReceipt(await response.json(),siteId,item.action,item.command);
    if(active.current){preserve(undefined);show(false);check(false);type('');await reload();}
  }catch{
    if(active.current)setError('unknown');
  }finally{lock.current=false;if(active.current)busy(false);}
 }
 if(info.state==='review'||info.state==='frozen')return <p role="status">{info.state==='review'?
  t('恢复期已结束，等待逐项复核。网址尚未开放申请。','The recovery period ended. This address remains on hold until reviewed.'):
  t('此网址已冻结或需人工审核。','This address is frozen or requires manual review.')}</p>;
 return <div className="website-field" data-address-phase={info.state}>
  {undo&&info.until&&<p role="status">{t('释放恢复期剩余 ','Recovery time remaining: ')}{info.remaining}
    {t(' 天，截止时间为 ',' days, until ')}<time dateTime={new Date(info.until).toISOString()}>
      {new Date(info.until).toLocaleString(locale,{timeZone:'UTC'})} UTC</time>{t('。目前已停止公开访问。',' · Public access is off.')}</p>}
  {!open&&!error&&<button type="button" className="dashboard-action dashboard-action-secondary" disabled={locked}
    onClick={()=>show(true)}>{title}</button>}
  {open&&!error&&<fieldset disabled={locked} className="website-options">
   <legend>{title} · {info.slug}</legend>
   <p>{undo?t('只恢复网址持有权，不自动发布网站或恢复图片授权。','Keep this address without publishing your site or restoring image permissions.'):
    t('确认后立即停止公开访问。30 天内可取消释放。届满复核后，其他用户可能取得此网址，原外部链接届时可能打开他人的网站。私人资料和历史记录将保留。只想暂时下线，请使用撤回网站。','Release stops public access immediately. You can cancel within 30 days. After review, someone else may claim the address and old external links may open their site. Private data and history stay with you. To take your site offline temporarily, withdraw it instead.')}</p>
   {!undo&&<label>{t('请再次输入网址名称','Retype the address name')}
    <input value={typed} onChange={e=>type(e.target.value)} maxLength={48} autoCapitalize="none" autoComplete="off" spellCheck={false}/></label>}
   <label><input type="checkbox" checked={accept} onChange={e=>check(e.target.checked)}/>
    {undo?t('我确认保留网址。','I want to keep this address.'):t('我了解并同意释放此网址。','I understand and agree to release this address.')}</label>
   <button type="button" className="dashboard-action dashboard-action-secondary"
    disabled={!accept||!undo&&typed!==info.slug}
    onClick={()=>void submit({action:undo?'cancel':'release',command:{requestId:crypto.randomUUID(),slug:info.slug,version:info.version,accept:true}})}>
    {undo?t('确认取消释放','Confirm cancellation'):t('确认释放网址','Confirm release')}</button>
   <button type="button" className="dashboard-action dashboard-action-text" onClick={()=>{show(false);check(false);type('');}}>{t('返回','Back')}</button>
  </fieldset>}
  {error&&<div role="status">
   <p>{error==='changed'?t('当前状态已改变，请重新读取。','The address changed. Reload its status.'):
    t('结果待确认，请重新读取或按原编号重试。','Result unknown. Reload or retry the same operation.')}</p>
   <button type="button" disabled={locked} onClick={()=>void reload()}>{t('重新读取','Reload')}</button>
   {pending&&<button type="button" disabled={locked} onClick={()=>void submit(pending)}>{t('按原编号重试','Retry same request')}</button>}
  </div>}
 </div>;
}
