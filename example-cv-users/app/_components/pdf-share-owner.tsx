'use client';

import {useCallback,useEffect,useRef,useState,type MouseEvent} from 'react';
import {watchAccountSession} from '../../lib/account/session-change';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto';
import {createShareToken,ownerSharePath,recipientSharePath,shareCatalog,shareCommand,shareFingerprint,shareLookup,
  shareReceipt,shareStatus,tokenDigest,type ShareAsset,type ShareCommand,type ShareExpiry,type ShareLookup,type ShareRecord} from '../../lib/pdf-share/contract';
import {renderSampleMedia,sampleMedia} from '../../lib/history/sample-media';
import {FileDialog,useFileDialog} from './local-file-dialog';
import {MediaMenu} from './media-menu';
import {formatShareTime,saveSharePdf,ShareViewerHeading} from './pdf-share-recipient';
import {PdfPreviewDialog} from './local-pdf-preview';
import {ShareCreateDialog} from './pdf-share-form';
import {sampleShareAssets} from '../../lib/pdf-share/examples';
import {DashboardIcon} from './dashboard';
import {useUiLocale} from './ui-locale';
import './pdf-share.css';

const isActiveSample=(record:ShareRecord)=>shareStatus(record,Date.now())==='active';
const pendingStoragePrefix='ecv:pdf-share-pending:';
const sampleExpired:ShareRecord={...sampleShareAssets[0],shareId:'7b12de96-b0c3-4bd8-8f41-c372eb0c542a',memo:'',
  createdAt:'2026-11-01T00:00:00.000Z',expiresAt:'2026-11-02T00:00:00.000Z',revokedAt:null};

function retain(scope:string,attempt?:ShareLookup){
  try{
    if(attempt)sessionStorage.setItem(pendingStoragePrefix+scope,JSON.stringify(attempt));
    else sessionStorage.removeItem(pendingStoragePrefix+scope);
  }catch{/* In-memory reconciliation is still available. */}
}
function restore(scope:string){
  try{
    for(const key of Object.keys(sessionStorage))
      if(key.startsWith(pendingStoragePrefix)&&key!==pendingStoragePrefix+scope)sessionStorage.removeItem(key);
    return shareLookup(JSON.parse(sessionStorage.getItem(pendingStoragePrefix+scope)??'null'));
  }catch{return undefined;}
}
function request(scope:string,path:string,signal:AbortSignal,body?:ShareCommand|ShareLookup){
  return fetch(ownerSharePath+path,{method:body?'POST':'GET',signal,cache:'no-store',credentials:'same-origin',redirect:'error',
    headers:{[workspaceScopeHeader]:scope,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
}

export function PdfShareOwner({scope,example,requestedAsset}:{scope:string;example:boolean;requestedAsset?:string|null}){
  const {locale}=useUiLocale(),t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const dialog=useFileDialog();
  const [assets,setAssets]=useState<ShareAsset[]>(example?sampleShareAssets:[]);
  const [records,setRecords]=useState<ShareRecord[]>(example?[sampleExpired]:[]);
  const [links,setLinks]=useState(new Map<string,string>());
  const [selected,setSelected]=useState<ShareAsset>();
  const [result,setResult]=useState<ShareRecord>();
  const [revoke,setRevoke]=useState<ShareRecord>();
  const [simulation,setSimulation]=useState<{shareId:string;lifetime:AbortController}>();
  const [status,setStatus]=useState<'loading'|'ready'|'failed'|'unknown'|'confirmed'|'no-link'|'invalid'|'abandoned'|'limited'>(example?'ready':'loading');
  const [catalogStatus,setCatalogStatus]=useState<'loading'|'ready'|'stale'|'unavailable'>(example?'ready':'loading');
  const [filter,setFilter]=useState<'all'|ReturnType<typeof shareStatus>>('all');
  const [copied,setCopied]=useState<{id:string;ok:boolean}>();
  const [shownLink,setShownLink]=useState<ShareRecord>();
  const [now,setNow]=useState<number>();
  const [timeZone,setTimeZone]=useState('UTC');
  const [pending,setPending]=useState<ShareLookup>();
  const [canRetry,setCanRetry]=useState(false);
  const previewLife=useRef<AbortController|null>(null);
  const previewTrigger=useRef<HTMLButtonElement>(null);
  const createButton=useRef<HTMLButtonElement>(null);
  const serverClock=useRef<{at:number;monotonic:number;wall:number}>(undefined);
  const resultTrigger=useRef<HTMLButtonElement>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const live=useRef<AbortController|null>(null),shortcuts=useRef<Map<string,string>>(new Map());
  const recipient=useRef<string|undefined>(undefined),busy=useRef(false),preparing=useRef(false);
  const submitted=useRef<ShareCommand|undefined>(undefined);

  const currentClock=useCallback(()=>{
    const anchor=serverClock.current;
    if(!anchor)return Date.now();
    // The wall clock counts device suspension on platforms whose monotonic
    // clock pauses in sleep. The monotonic delta covers a backward clock step.
    return anchor.at+Math.max(performance.now()-anchor.monotonic,Date.now()-anchor.wall);
  },[]);
  const observeClock=useCallback((response:Response)=>{
    const time=Date.parse(response.headers.get('Date')??'');
    if(Number.isFinite(time))serverClock.current={at:time,monotonic:performance.now(),wall:Date.now()};
  },[]);
  const refresh=useCallback(async(signal:AbortSignal,keepOnFailure=false)=>{
    try{
      const response=await request(scope,'',signal);
      if([401,403,409].includes(response.status)||response.ok&&response.headers.get(workspaceScopeHeader)!==scope){
        if(!signal.aborted){setAssets([]);setRecords([]);setLinks(new Map());setCatalogStatus('unavailable');}
        return 'denied' as const;
      }
      if(!response.ok)throw Error('SHARE_CATALOG_UNAVAILABLE');
      const json=await response.json(),catalog=shareCatalog(json);
      if(!catalog)throw Error('SHARE_CATALOG_UNAVAILABLE');
      signal.throwIfAborted();
      observeClock(response);setNow(currentClock());
      recipient.current=json&&typeof json==='object'&&'recipientOrigin' in json&&typeof json.recipientOrigin==='string'?json.recipientOrigin:undefined;
      setAssets(recipient.current?catalog.assets:[]);
      setRecords(catalog.shares);setCatalogStatus('ready');
      return 'ready' as const;
    }catch{
      if(!signal.aborted){
        setCatalogStatus(keepOnFailure?'stale':'unavailable');
        if(!keepOnFailure){setAssets([]);setRecords([]);setLinks(new Map());}
      }
      return 'failed' as const;
    }
  },[scope,currentClock,observeClock]);

  useEffect(()=>{
    const controller=new AbortController();
    live.current=controller;
    const transientLinks=shortcuts.current;
    const tick=()=>setNow(currentClock());
    const interval=window.setInterval(tick,15_000);
    window.addEventListener('focus',tick);
    function clear(){
      controller.abort();previewLife.current?.abort();retain(scope);shortcuts.current.clear();submitted.current=undefined;setLinks(new Map());
      setPending(undefined);setCanRetry(false);setAssets([]);setRecords([]);setSelected(undefined);setRevoke(undefined);setSimulation(undefined);setResult(undefined);setShownLink(undefined);setCopied(undefined);setCatalogStatus('unavailable');
    }
    const stop=watchAccountSession(clear);
    const hide=()=>{
      controller.abort();shortcuts.current.clear();previewLife.current?.abort();submitted.current=undefined;setLinks(new Map());
      setAssets([]);setRecords([]);setSelected(undefined);setSimulation(undefined);setRevoke(undefined);setResult(undefined);setShownLink(undefined);setCopied(undefined);setCatalogStatus('unavailable');
    };
    const resume=(event:PageTransitionEvent)=>{if(event.persisted)window.location.reload();};
    window.addEventListener('pagehide',hide);
    window.addEventListener('pageshow',resume);
    queueMicrotask(()=>{
      if(controller.signal.aborted)return;
      setTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone??'UTC');
      tick();
      if(!example){
        const attempt=restore(scope);
        setPending(attempt);setStatus(attempt?'unknown':'loading');
        void refresh(controller.signal).then(outcome=>{if(!controller.signal.aborted&&!attempt)setStatus(outcome==='ready'?'ready':'failed');});
      }
    });
    return ()=>{
      window.clearInterval(interval);window.removeEventListener('focus',tick);window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',resume);stop?.();controller.abort();transientLinks.clear();
    };
  },[example,scope,refresh,currentClock]);

  async function perform(command?:ShareCommand,settle=false){
    const signal=live.current?.signal;
    if(!signal||signal.aborted||busy.current||command&&pending&&command!==submitted.current)return;
    busy.current=true;
    let next=pending;
    try{
      if(command){
        next={key:command.key,fingerprint:await shareFingerprint(command)};
        signal.throwIfAborted();
        submitted.current=command;retain(scope,next);setPending(next);setCanRetry(true);
      }
      if(!next)return;
      const reply=await request(scope,command?'':'/receipt',signal,command??(settle?{...next,settle:true}:next));
      signal.throwIfAborted();
      if(reply.headers.get(workspaceScopeHeader)!==scope)throw Error('SHARE_WORKSPACE_CHANGED');
      observeClock(reply);
      if(command&&[400,403,404,409,422,429].includes(reply.status)){
        retain(scope);setPending(undefined);setCanRetry(false);submitted.current=undefined;shortcuts.current.delete(next.key);
        setStatus(reply.status===429?'limited':command.action==='create'&&[400,422].includes(reply.status)?'invalid':'failed');return;
      }
      const result=shareReceipt(await reply.json(),next.key);
      signal.throwIfAborted();
      if(!reply.ok||!result||result.state==='unknown')throw Error('SHARE_COMMIT_UNKNOWN');
      if(result.state==='abandoned'){
        retain(scope);setPending(undefined);setCanRetry(false);submitted.current=undefined;
        shortcuts.current.delete(next.key);setStatus('abandoned');return;
      }
      const link=shortcuts.current.get(next.key),record=result.share;
      const fresh=await refresh(signal,true);
      signal.throwIfAborted();
      retain(scope);setPending(undefined);setCanRetry(false);submitted.current=undefined;shortcuts.current.delete(next.key);
      if(fresh==='denied'){setStatus('failed');return;}
      if(fresh==='failed')setRecords(rows=>[record,...rows.filter(item=>item.shareId!==record.shareId)]);
      if(link&&!record.revokedAt){
        if(!serverClock.current&&command?.action==='create')
          serverClock.current={at:Date.parse(record.createdAt),monotonic:performance.now(),wall:Date.now()};
        setLinks(previous=>new Map(previous).set(record.shareId,link));
        if(result.action==='create')setResult(record);
      }
      if(record.revokedAt)setLinks(previous=>{const updated=new Map(previous);updated.delete(record.shareId);return updated;});
      setStatus(result.action==='revoke'||link&&!record.revokedAt?'confirmed':'no-link');setNow(currentClock());
    }catch{if(!signal.aborted)setStatus('unknown');}
    finally{busy.current=false;}
  }

  async function create(asset:ShareAsset,expiry:ShareExpiry,memo:string){
    if(pending||busy.current||preparing.current)return;
    const signal=live.current?.signal;
    if(!signal||signal.aborted)return;
    const token=createShareToken(),key=crypto.randomUUID();
    preparing.current=true;
    const digest=await tokenDigest(token).finally(()=>{preparing.current=false;});
    const draft=shareCommand({action:'create',key,assetId:asset.id,version:asset.version,digest,expiry,memo});
    if(signal.aborted)return;
    if(!draft||draft.action!=='create'||'at' in draft.expiry&&Date.parse(draft.expiry.at)<=currentClock()){
      setStatus('invalid');return;
    }
    if(example){
      const at=Date.now(),until='at' in draft.expiry?Date.parse(draft.expiry.at):at+draft.expiry.minutes*60_000;
      if(until-at<60_000||until-at>90*86400_000){setStatus('invalid');return;}
      if(records.length>=200||records.filter(row=>shareStatus(row,at)==='active').length>=30){setStatus('limited');return;}
      const shareId=crypto.randomUUID();
      const record={...asset,shareId,createdAt:new Date(at).toISOString(),expiresAt:new Date(until).toISOString(),revokedAt:null,memo:draft.memo};
      setRecords(list=>[record,...list]);
      setLinks(prev=>new Map(prev).set(shareId,'https://share.example.invalid/resume#example-'+shareId));
      setStatus('confirmed');setNow(at);setResult(record);
    }else{
      if(!recipient.current)return;
      shortcuts.current.set(key,recipient.current+recipientSharePath+'#'+token);
      void perform(draft);
    }
    setSelected(undefined);dialog.close();
  }
  function confirmRevocation(){
    if(!revoke||pending)return;
    const item=revoke;
    setRevoke(undefined);dialog.close();
    if(example){
      setRecords(rows=>rows.map(row=>row.shareId===item.shareId?{...row,revokedAt:new Date().toISOString()}:row));
      setLinks(previous=>{const updated=new Map(previous);updated.delete(item.shareId);return updated;});
      setStatus('confirmed');
    }else void perform({action:'revoke',key:crypto.randomUUID(),shareId:item.shareId});
  }

  const currentTime=now??Date.parse(sampleExpired.expiresAt);
  useEffect(()=>{
    if(!simulation)return;
    const record=records.find(item=>item.shareId===simulation.shareId);
    if(!record||record.revokedAt)return;
    const delay=Date.parse(record.expiresAt)-Date.now();
    if(delay<=0||delay>2_147_483_647)return;
    const id=window.setTimeout(()=>setNow(Date.now()),delay);
    return ()=>window.clearTimeout(id);
  },[records,simulation]);
  const date=(value:string)=>formatShareTime(value,locale,timeZone);
  const labels={all:t('全部','All'),active:t('有效','Active'),expired:t('已过期','Expired'),revoked:t('已撤销','Revoked')};
  const counts={all:records.length,active:0,expired:0,revoked:0};
  for(const record of records)counts[shareStatus(record,currentTime)]++;
  const filtered=filter==='all'?records:records.filter(record=>shareStatus(record,currentTime)===filter);
  const hinted=assets.find(file=>file.id===requestedAsset);
  const missingHint=requestedAsset!==undefined&&!hinted&&catalogStatus==='ready';
  const canCreate=catalogStatus==='ready'&&!!assets.length&&!pending;
  const displayed=result??shownLink;
  const previewed=records.find(item=>item.shareId===simulation?.shareId)??(displayed?.shareId===simulation?.shareId?displayed:undefined);
  const statusMessage={
    loading:t('正在读取分享…','Loading shares…'),
    failed:t('无法完成操作。请检查当前文件和工作区权限。','The operation could not be completed. Check the file and workspace access.'),
    invalid:t('服务未接受该有效期或备注。请检查时间和工作区限制。','The service rejected the expiry or note. Check the time and workspace limits.'),
    limited:t('已达到当前分享数量上限。','The current share limit has been reached.'),
    unknown:t('结果待核对。请查询原请求。','Result pending. Check the original request.'),
    confirmed:t('分享记录已更新。','Share record updated.'),
    'no-link':t('已确认创建。原链接无法恢复，仍可管理或撤销该记录。','Creation confirmed. The original link is unavailable. You can still manage or revoke the record.'),
    abandoned:t('已结束原请求，未创建或更改分享。','The original request is closed. No share was created or changed.'),
    ready:'',
  }[status];

  function currentLink(item:ShareRecord){
    return shareStatus(item,currentClock())==='active'?links.get(item.shareId):undefined;
  }
  async function copyLink(item:ShareRecord){
    const link=currentLink(item),signal=live.current?.signal;
    if(!link||!signal||signal.aborted)return;
    let ok=false;
    try{await navigator.clipboard.writeText(link);ok=true;}catch{/* The user can copy it from the link dialog. */}
    if(!signal.aborted)setCopied({id:item.shareId,ok});
  }
  function feedback(item:ShareRecord){
    return copied?.id===item.shareId&&<span className="pdf-share-feedback" role="status">{copied.ok?
      t('已复制','Copied'):t('复制失败，可手动复制链接。','Clipboard unavailable. Copy the link manually.')}</span>;
  }
  function openPreview(item:ShareRecord,event:MouseEvent<HTMLButtonElement>){
    if(!example&&shareStatus(item,currentClock())==='active'){
      const link=currentLink(item);
      if(link)window.open(link,'_blank','noopener,noreferrer');
      return;
    }
    previewTrigger.current=event.currentTarget;
    previewLife.current?.abort();
    const lifetime=new AbortController();
    previewLife.current=lifetime;setSimulation({shareId:item.shareId,lifetime});
  }
  const closePreview=useCallback(()=>{
    const lifetime=previewLife.current;
    if(!lifetime)return;
    previewLife.current=null;lifetime.abort();setSimulation(undefined);
    requestAnimationFrame(()=>previewTrigger.current?.focus({preventScroll:true}));
  },[]);
  useEffect(()=>()=>previewLife.current?.abort(),[]);
  function closeResult(){
    setResult(undefined);setShownLink(undefined);
    requestAnimationFrame(()=>{
      const trigger=resultTrigger.current??createButton.current;
      if(trigger?.isConnected&&!trigger.disabled)trigger.focus({preventScroll:true});
      else heading.current?.focus({preventScroll:true});
      resultTrigger.current=null;
    });
  }

  return <section className="pdf-share-owner" aria-labelledby="pdf-share-title">
    <header className="pdf-share-section-title">
      <div><h1 id="pdf-share-title" ref={heading} tabIndex={-1}>{t('简历分享','Résumé sharing')}</h1>
        <p>{t('为固定版本的简历创建限时链接，在这里管理有效期和撤销。','Create time-limited links to a fixed résumé version and manage access here.')}</p>
      </div>
      <button ref={createButton} type="button" className="media-button media-button-primary" aria-haspopup="dialog" disabled={!canCreate}
        onClick={event=>{resultTrigger.current=null;setSelected(hinted??assets[0]);setStatus('ready');dialog.show(event);}}>{t('创建分享','New share')}</button>
    </header>
    <div className="pdf-share-source">
      <strong>{example?t('示例模式','Sample mode'):t('已验证 PDF','Verified PDFs')}</strong>
      <p>{example?
        t('示例使用合成 PDF。演示地址使用专用 .invalid 域名，不会在外部解析。请用「接收方预览」体验。浏览器里的私人 PDF 不会通过此流程发送。','Examples use sample PDFs. The reserved .invalid domain cannot resolve externally. Use Recipient preview here. Private PDFs in this browser are never sent by this flow.'):
        t('文件来自此工作区中已通过验证的中文或英文 PDF，包含未关联的文件。','Choose a verified Chinese or English PDF from this workspace, including unassigned files.')}</p>
    </div>
    {hinted&&<p className="pdf-share-selection">{t('已预选文件','Selected file')} · <strong>{hinted.name}</strong></p>}
    {missingHint&&<p role="status" className="pdf-share-selection">{t('该文件当前不可分享。请从可用 PDF 中选择。','This file is unavailable for sharing. Choose an eligible PDF.')}</p>}
    {catalogStatus==='ready'&&!assets.length&&<p>{t('文件目录中暂无可分享的已验证 PDF。','The file directory has no verified PDFs available for sharing.')}</p>}
    <div className="pdf-share-notice" role="status">{(!selected||!['invalid','limited'].includes(status))&&statusMessage}
      {catalogStatus==='stale'&&<span>{t(' 目录暂不可同步，以下为已取得的记录。',' The directory could not be refreshed. Showing records already received.')}</span>}
    </div>
    {pending&&<div className="pdf-share-actions pdf-share-reconcile">
      <button type="button" className="media-button" onClick={()=>void perform()}>{t('核对原请求','Check original request')}</button>
      {canRetry&&<button type="button" className="media-button" onClick={()=>void perform(submitted.current)}>{t('用原请求重试','Retry original request')}</button>}
      <button type="button" className="media-button media-button-subtle" onClick={()=>void perform(undefined,true)}>
        {t('结束未提交请求','Close if uncommitted')}</button>
    </div>}
    <div className="pdf-share-record-heading">
      <h2>{t('分享记录','Share links')}</h2>
      <div className="pdf-share-filters" role="group" aria-label={t('按状态筛选','Filter by status')}>
        {(['all','active','expired','revoked'] as const).map(state=><button key={state} type="button" className="media-button"
          aria-pressed={filter===state} onClick={()=>setFilter(state)}>{labels[state]}
          {['ready','stale'].includes(catalogStatus)&&<span>{counts[state]}</span>}</button>)}
      </div>
    </div>
    {!filtered.length&&catalogStatus==='ready'&&<p className="pdf-share-empty">{filter==='all'?
      t('还没有分享记录。','No share links yet.'):t('此状态下暂无记录。','No shares match this status.')}</p>}
    <ul className="pdf-share-list">{filtered.map(item=>{
      const state=shareStatus(item,currentTime),link=state==='active'?links.get(item.shareId):undefined;
      return <li key={item.shareId}>
        <div className="pdf-share-record"><span className="pdf-share-file-icon"><DashboardIcon kind="resume"/></span>
          <div className="pdf-share-file"><strong>{item.name}</strong>
            <small>{item.language==='zh'?t('中文 PDF','Chinese PDF'):t('英文 PDF','English PDF')}{item.memo&&' · '+item.memo}</small>
            <small>{t('创建','Created')} · <time dateTime={item.createdAt}>{date(item.createdAt)}</time></small>
            {state==='active'&&!link&&<small>{t('原链接仅在创建后临时可用。','The original link is only available temporarily after creation.')}</small>}
          </div>
        </div>
        <div className="pdf-share-record-status"><span className="pdf-share-state" data-state={state}>{labels[state]}</span>
          <small>{t('失效','Expires')} · <time dateTime={item.expiresAt}>{date(item.expiresAt)}</time></small>
        </div>
        <div className="pdf-share-actions pdf-share-record-actions">
          {!example&&<MediaMenu compact label={t('文件版本','File version')} accessibleLabel={t('文件版本','File version')+' · '+item.name}>
            <code className="pdf-share-pinned-version">{item.version}</code>
          </MediaMenu>}
          {(example||link||state!=='active')&&<button type="button" className="media-button" onClick={event=>openPreview(item,event)}>
            {t('接收方预览','Recipient preview')}</button>}
          {link&&<><button type="button" className="media-button" onClick={()=>void copyLink(item)}>{t('复制链接','Copy link')}</button>
            <button type="button" className="media-button" onClick={event=>{resultTrigger.current=event.currentTarget;setCopied(undefined);setShownLink(item);}}>{t('查看链接','View link')}</button></>}
          {state==='active'&&<button type="button" className="media-button pdf-share-revoke" disabled={!!pending} aria-haspopup="dialog"
            onClick={event=>{setRevoke(item);dialog.show(event);}}>{t('撤销','Revoke')}</button>}
          {feedback(item)}
        </div>
      </li>;
    })}</ul>
    {dialog.open&&selected&&<ShareCreateDialog assets={assets} initial={selected} example={example} pending={!!pending} clock={currentClock}
      problem={status==='invalid'||status==='limited'?status:undefined} onEdit={()=>{if(status==='invalid'||status==='limited')setStatus('ready');}} close={()=>{setSelected(undefined);dialog.close();}} onSubmit={(asset,expiry,memo)=>void create(asset,expiry,memo)}/>}
    {dialog.open&&revoke&&<FileDialog title={t('撤销此分享？','Revoke this share?')} close={()=>{setRevoke(undefined);dialog.close();}} className="pdf-share-confirm">
      <p><strong>{revoke.name}</strong></p>
      <p>{t('撤销后旧链接无法发起新的读取。已经下载的副本无法收回。','After revocation this link cannot make new reads. Downloaded copies cannot be recalled.')}</p>
      <div className="pdf-share-actions pdf-share-dialog-actions"><button type="button" className="media-button" data-dialog-focus onClick={()=>{setRevoke(undefined);dialog.close();}}>{t('取消','Cancel')}</button>
        <button type="button" className="media-button media-delete-confirm" onClick={confirmRevocation}>{t('确认撤销','Revoke share')}</button></div>
    </FileDialog>}
    {displayed&&!simulation&&<FileDialog title={result?t('分享已创建','Share created'):t('分享链接','Share link')} close={closeResult} className="pdf-share-confirm">
      <div className="pdf-share-result">
        <strong>{displayed.name}</strong>
        <p>{t('失效时间','Expires')} · <time dateTime={displayed.expiresAt}>{date(displayed.expiresAt)}</time></p>
        {shareStatus(displayed,currentTime)==='active'&&links.get(displayed.shareId)?<>
          <label>{t('分享链接地址','Share URL')}<input className="pdf-share-copy" value={links.get(displayed.shareId)} readOnly autoComplete="off"/></label>
          {example&&<p className="pdf-share-limit">{t('演示地址仅在此处展示，外部无法访问。','This example address is for demonstration and cannot open externally.')}</p>}
          <div className="pdf-share-actions">
            <button type="button" className="media-button" onClick={()=>void copyLink(displayed)}>{t('复制链接','Copy link')}</button>
            <button type="button" className="media-button" onClick={event=>openPreview(displayed,event)}>{t('接收方预览','Recipient preview')}</button>
            {feedback(displayed)}
          </div>
        </>:<p>{t('此链接无法恢复或已失效。','This link is unavailable or has expired.')}</p>}
        <div className="pdf-share-actions pdf-share-dialog-actions"><button type="button" data-dialog-focus className="media-button media-button-primary" onClick={closeResult}>{t('完成','Done')}</button></div>
      </div>
    </FileDialog>}
    {simulation&&previewed&&<ShareRecordPreview record={previewed} example={example}
      active={shareStatus(previewed,currentTime)==='active'} lifetime={simulation.lifetime} close={closePreview}/>}
  </section>;
}

function ShareRecordPreview({record,example,active,lifetime,close}:{
  record:ShareRecord;example:boolean;active:boolean;lifetime:AbortController;close:()=>void;
}){
  const {locale}=useUiLocale(),t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const sample=example&&active?sampleMedia({slot:'pdf-'+record.language,name:record.name,version:record.version}):undefined;
  if(sample)return <SampleSharePreview sample={sample} record={record} lifetime={lifetime} close={close}/>;
  return <UnavailableSharePreview record={record} example={example} close={close}
    message={!active?t('此分享已过期或被撤销。','This share has expired or been revoked.'):
      t('此链接无法访问。','This link is unavailable.')}/>;
}

function SampleSharePreview({sample,record,lifetime,close}:{
  sample:NonNullable<ReturnType<typeof sampleMedia>>;record:ShareRecord;lifetime:AbortController;close:()=>void;
}){
  const {locale}=useUiLocale(),t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const [bytes,setBytes]=useState<Blob>();
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    const signal=AbortSignal.any([lifetime.signal,controller.signal]);
    void renderSampleMedia(sample,signal).then(value=>{if(!signal.aborted)setBytes(value);},
      ()=>{if(!signal.aborted)setFailed(true);});
    return ()=>controller.abort();
  },[lifetime,sample]);
  const read=useCallback(()=>bytes,[bytes]);
  if(!bytes||failed)return <UnavailableSharePreview record={record} example close={close}
    message={failed?t('此链接无法访问。','This link is unavailable.'):t('正在准备示例 PDF…','Preparing the sample PDF…')}/>;
  return <PdfPreviewDialog name={record.name} lifetime={lifetime} read={read} dismiss={close}
    shareHeading={<ShareViewerHeading expiresAt={record.expiresAt} example/>}
    download={<button type="button" className="media-button media-button-primary" onClick={()=>{
      if(!lifetime.signal.aborted&&isActiveSample(record))saveSharePdf(bytes,record.name);
    }}>{t('下载 PDF','Download PDF')}</button>}/>;
}

function UnavailableSharePreview({record,example,close,message}:{
  record:ShareRecord;example:boolean;close:()=>void;message:string;
}){
  const {locale}=useUiLocale(),t=(zh:string,en:string)=>locale==='zh'?zh:en;
  return <FileDialog title={t('接收方预览','Recipient preview')} className="pdf-share-confirm pdf-share-receiver-status" close={close}>
    <ShareViewerHeading expiresAt={record.expiresAt} example={example}/>
    <p><strong>{record.name}</strong></p>
    <p role="status">{message}</p>
    <div className="pdf-share-dialog-actions"><button data-dialog-focus type="button" className="media-button" onClick={close}>{t('关闭','Close')}</button></div>
  </FileDialog>;
}
