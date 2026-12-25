'use client';

import {useEffect,useRef,useState} from 'react';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto';
import {addressRenameMarker} from '../../lib/publication/j6-release-contract';
import {addressPath,type TextStatus} from '../../lib/publication/text-review';
import {normalizeSlug,publicAddress} from '../../lib/publication/workspace-site';
import {readRenameCommand,readRenameReply,type RenameAction,type RenameCommand} from '../../lib/publication/address-rename';
import {useUiLocale} from './ui-locale';

async function call(scope:string,siteId:string,action:RenameAction,command:unknown){
  const response=await fetch(addressPath,{method:'POST',credentials:'same-origin',cache:'no-store',
    redirect:'error',signal:AbortSignal.timeout(15000),headers:{[workspaceScopeHeader]:scope,'Content-Type':'application/json'},
    body:JSON.stringify({siteId,action,command})});
  if(response.headers.get(workspaceScopeHeader)!==scope)throw Error('WORKSPACE_CHANGED');
  if(response.status!==200)return {status:response.status};
  return {status:200,value:readRenameReply(action,await response.json(),siteId,readRenameCommand(action,command))};
}

// This control is deliberately absent on the publication workspace. Existing
// published content is moved, never materialized again from the saved draft.
export function AddressRename({scope,siteId,state,disabled,reload}:{scope:string;siteId:string;state:TextStatus;disabled:boolean;reload:()=>Promise<void>}){
  const {locale}=useUiLocale(),t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const marker=addressRenameMarker(scope);
  const [enabled,setEnabled]=useState(false),[open,setOpen]=useState(false),[value,setValue]=useState('');
  const [available,setAvailable]=useState<boolean>(),[accept,setAccept]=useState(false),[busy,setBusy]=useState(false);
  const [pending,setPending]=useState<RenameCommand>(),[retry,setRetry]=useState(false);
  const [notice,setNotice]=useState<'unknown'|'confirmed'|'conflict'|'limited'|'failed'|'storage'>();
  const active=useRef(false),locked=useRef(false);
  const oldSlug=state.reservation?.slug,oldState=state.reservation?.state;
  const label=normalizeSlug(value);
  useEffect(()=>{
    active.current=true;
    setEnabled(false);setOpen(false);setAvailable(undefined);setAccept(false);setRetry(false);setPending(undefined);
    let current=true;
    try{
      const raw=sessionStorage.getItem(marker);
      if(raw!==null){
        const parsed=JSON.parse(raw);
        if(parsed.siteId!==siteId)throw Error('WRONG_SITE');
        const saved=readRenameCommand('rename',parsed.command) as RenameCommand;
        setPending(saved);setNotice('unknown');setOpen(true);
      }
    }catch{setNotice('storage');setOpen(true);}
    void call(scope,siteId,'rename-status',null).then(r=>{
      if(current&&active.current&&r.status===200&&r.value&&'enabled' in r.value)setEnabled(r.value.enabled);
    }).catch(()=>{});
    return ()=>{current=false;active.current=false;};
  },[marker,scope,siteId,oldSlug,oldState,state.revision,state.snapshotId]);
  async function check(){
    if(!enabled||disabled||locked.current||!label||pending)return;
    locked.current=true;setBusy(true);setNotice(undefined);setAvailable(undefined);setAccept(false);
    try{
      const r=await call(scope,siteId,'rename-check',{slug:label});
      if(!active.current)return;
      if(r.status===200&&r.value&&'available' in r.value)setAvailable(r.value.available);
      else setNotice(r.status===429?'limited':'failed');
    }catch{if(active.current)setNotice('failed');}
    finally{locked.current=false;if(active.current)setBusy(false);}
  }
  async function execute(command:RenameCommand,receipt=false){
    if(disabled||locked.current)return;
    locked.current=true;setBusy(true);setRetry(false);
    try{
      if(!receipt){
        try{sessionStorage.setItem(marker,JSON.stringify({siteId,command}));}
        catch{setNotice('storage');return;}
      }
      setPending(command);setNotice('unknown');
      const r=await call(scope,siteId,receipt?'rename-receipt':'rename',command);
      if(!active.current)return;
      if(r.status===200&&r.value&&'state' in r.value){
        if(r.value.state==='confirmed'){
          sessionStorage.removeItem(marker);setPending(undefined);setNotice('confirmed');
          setOpen(false);setValue('');setAccept(false);setAvailable(undefined);
          await reload();
        }else{setNotice('unknown');setRetry(true);}
      }else if(!receipt&&!pending&&[400,403,409,429].includes(r.status)){
        // A signed server rejection is not a successful switch. Discard
        // the attempted input and reload the actual current address.
        sessionStorage.removeItem(marker);setPending(undefined);setAvailable(undefined);setAccept(false);
        setNotice(r.status===409?'conflict':r.status===429?'limited':'failed');await reload();
      }else setNotice('unknown');
    }catch{if(active.current)setNotice('unknown');}
    finally{locked.current=false;if(active.current)setBusy(false);}
  }
  function submit(){
    if(!enabled||!oldSlug||!(oldState==='reserved'||oldState==='verified')||!label||!available||!accept||pending)return;
    const command:RenameCommand={slug:label,oldSlug,oldState,publicationRevision:state.revision,snapshotId:state.snapshotId,
      requestId:crypto.randomUUID(),accept:true};
    void execute(command);
  }
  if(!enabled&&!pending&&notice!=='storage'&&notice!=='confirmed')return null;
  const messages={unknown:t('更换结果待确认，请核对原操作。不要重复发起新请求。','Result unknown. Check the original request before starting another.'),
    confirmed:t('网址更换已确认，请核对当前网站地址。','Address change confirmed. Check the current website address.'),
    conflict:t('该网址已占用或原网站状态已经变化，请刷新后重新选择。','Address taken or site state changed. Refresh before choosing again.'),
    limited:t('更换或查询过于频繁，请稍后再试。','Too many changes or checks. Try later.'),failed:t('暂时无法更换网址。','Address change unavailable.'),
    storage:t('无法安全保留操作编号，未发起更换。','Could not retain the operation ID. No new change was sent.')};
  return <div className="website-field address-rename">
    {!open&&enabled&&<button type="button" className="dashboard-action dashboard-action-secondary" disabled={disabled||busy}
      onClick={()=>{setOpen(true);setNotice(undefined);}}>{t('更换网址','Change address')}</button>}
    {open&&pending?<div className="website-field">
      <p>{publicAddress(pending.slug,'reserved')}</p>
      <div className="website-status-actions">
        <button type="button" className="dashboard-action dashboard-action-secondary" disabled={disabled||busy} onClick={()=>void execute(pending,true)}>{t('核对网址更换结果','Check address change')}</button>
        {retry&&enabled&&<button type="button" className="dashboard-action dashboard-action-secondary" disabled={disabled||busy} onClick={()=>void execute(pending)}>{t('按原编号重试更换','Retry original change')}</button>}
      </div>
    </div>:open&&enabled?<div className="website-field">
      <label htmlFor="rename-site-slug">{t('新网址名称','New address name')}</label>
      <input id="rename-site-slug" value={value} maxLength={48} autoCapitalize="none" spellCheck={false}
        disabled={disabled||busy} onChange={e=>{setValue(e.target.value.toLowerCase());setAvailable(undefined);setAccept(false);setNotice(undefined);}}/>
      <p>{label?publicAddress(label,'reserved'):t('输入 3–48 个英文字母、数字或连字符。','Use 3–48 letters, digits or hyphens.')}</p>
      <p>{t('更换后旧网址将停止访问并保留占用保护，暂不能换回，也不会跳转。已公开内容和隐私设置保持不变，未发布修改不会公开。','The old address will stop working and remain reserved. It cannot currently be reclaimed or redirected. Public content and privacy stay unchanged; pending draft edits will not be published.')}</p>
      <div className="website-status-actions">
        <button type="button" className="dashboard-action dashboard-action-secondary" disabled={disabled||busy||!label||label===oldSlug} onClick={()=>void check()}>{t('检查新网址','Check new address')}</button>
        <button type="button" className="dashboard-action dashboard-action-text" disabled={busy} onClick={()=>{setOpen(false);setValue('');setAccept(false);setAvailable(undefined);setNotice(undefined);}}>{t('取消','Cancel')}</button>
      </div>
      {available!==undefined&&<p role="status">{available?t('新网址可用。','New address is available.'):t('新网址不可用，请另选名称。','This address is unavailable. Choose another.')}</p>}
      {available&&<div className="website-options"><label><input type="checkbox" checked={accept} disabled={disabled||busy} onChange={e=>setAccept(e.target.checked)}/>
        {t('我确认使用新网址，并了解旧链接将失效。','I confirm the new address and understand that old links will stop working.')}</label>
        <button type="button" className="dashboard-action dashboard-action-primary" disabled={!accept||disabled||busy} onClick={submit}>{t('确认更换网址','Confirm address change')}</button></div>}
    </div>:null}
    {notice&&<p role="status">{messages[notice]}</p>}
  </div>;
}
