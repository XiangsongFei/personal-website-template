'use client';

import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import {watchAccountSession} from '../../lib/account/session-change';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto';
import {createShareToken,ownerSharePath,recipientSharePath,shareCatalog,shareCommand,shareFingerprint,shareLookup,
  sharePresets,shareReceipt,shareStatus,tokenDigest,wallTimeUTC,type ShareAsset,type ShareCommand,type ShareLookup,type ShareRecord} from '../../lib/pdf-share/contract';
import {renderSampleMedia,sampleFileReferences,sampleMedia} from '../../lib/history/sample-media';
import {FileDialog,useFileDialog} from './local-file-dialog';
import {PdfShareDocument} from './pdf-share-recipient';
import {useUiLocale} from './ui-locale';
import './pdf-share.css';

const sampleAssets:ShareAsset[]=sampleFileReferences(0).filter(f=>f.slot==='pdf-zh'||f.slot==='pdf-en').map(f=>({
  id:f.version,version:f.version,name:f.name,language:f.slot==='pdf-zh'?'zh':'en',
}));
const pendingStoragePrefix='ecv:pdf-share-pending:';
const sampleExpired:ShareRecord={...sampleAssets[0],shareId:'7b12de96-b0c3-4bd8-8f41-c372eb0c542a',memo:'',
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

export function PdfShareOwner({scope,example}:{scope:string;example:boolean}){
  const {locale}=useUiLocale(),t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const dialog=useFileDialog();
  const [assets,setAssets]=useState<ShareAsset[]>(example?sampleAssets:[]);
  const [records,setRecords]=useState<ShareRecord[]>(example?[sampleExpired]:[]);
  const [links,setLinks]=useState(new Map<string,string>());
  const [selected,setSelected]=useState<ShareAsset>();
  const [period,setPeriod]=useState('7');
  const [quantity,setQuantity]=useState('12');
  const [unit,setUnit]=useState('hours');
  const [calendar,setCalendar]=useState('');
  const [zone,setZone]=useState('UTC');
  const [useUTC,setUseUTC]=useState(false);
  const [memo,setMemo]=useState('');
  const [revoke,setRevoke]=useState<ShareRecord>();
  const [simulation,setSimulation]=useState<{record:ShareRecord;lifetime:AbortController}>();
  const [status,setStatus]=useState<'loading'|'ready'|'failed'|'unknown'|'confirmed'|'no-link'|'invalid'|'abandoned'>(example?'ready':'loading');
  const [copy,setCopy]=useState('');
  const [now,setNow]=useState<number>();
  const [pending,setPending]=useState<ShareLookup>();
  const [canRetry,setCanRetry]=useState(false);
  const previewLife=useRef<AbortController|null>(null);
  const live=useRef<AbortController|null>(null),shortcuts=useRef<Map<string,string>>(new Map());
  const recipient=useRef<string|undefined>(undefined),busy=useRef(false),preparing=useRef(false);
  const submitted=useRef<ShareCommand|undefined>(undefined);

  const refresh=useCallback(async(signal:AbortSignal,keepOnFailure=false)=>{
    try{
      const response=await request(scope,'',signal);
      if([401,403,409].includes(response.status)||response.ok&&response.headers.get(workspaceScopeHeader)!==scope){
        if(!signal.aborted){setAssets([]);setRecords([]);setLinks(new Map());}
        return 'denied' as const;
      }
      if(!response.ok)throw Error('SHARE_CATALOG_UNAVAILABLE');
      const json=await response.json(),catalog=shareCatalog(json);
      if(!catalog)throw Error('SHARE_CATALOG_UNAVAILABLE');
      signal.throwIfAborted();
      recipient.current=json&&typeof json==='object'&&'recipientOrigin' in json&&typeof json.recipientOrigin==='string'?json.recipientOrigin:undefined;
      setAssets(recipient.current?catalog.assets:[]);
      setRecords(catalog.shares);
      return 'ready' as const;
    }catch{
      if(!signal.aborted&&!keepOnFailure){setAssets([]);setRecords([]);setLinks(new Map());}
      return 'failed' as const;
    }
  },[scope]);

  useEffect(()=>{
    const controller=new AbortController();
    live.current=controller;
    const transientLinks=shortcuts.current;
    const tick=()=>setNow(Date.now());
    const interval=window.setInterval(tick,15_000);
    function clear(){
      controller.abort();previewLife.current?.abort();retain(scope);shortcuts.current.clear();submitted.current=undefined;setLinks(new Map());
      setPending(undefined);setCanRetry(false);setAssets([]);setRecords([]);setSelected(undefined);setRevoke(undefined);setSimulation(undefined);setMemo('');setCopy('');
    }
    const stop=watchAccountSession(clear);
    const hide=()=>{
      controller.abort();shortcuts.current.clear();previewLife.current?.abort();submitted.current=undefined;setLinks(new Map());
      setAssets([]);setRecords([]);setSelected(undefined);setMemo('');setSimulation(undefined);setRevoke(undefined);
    };
    const resume=(event:PageTransitionEvent)=>{if(event.persisted)window.location.reload();};
    window.addEventListener('pagehide',hide);
    window.addEventListener('pageshow',resume);
    queueMicrotask(()=>{
      if(controller.signal.aborted)return;
      setZone(Intl.DateTimeFormat().resolvedOptions().timeZone??'UTC');
      tick();
      if(!example){
        const attempt=restore(scope);
        setPending(attempt);setStatus(attempt?'unknown':'loading');
        void refresh(controller.signal).then(outcome=>{if(!controller.signal.aborted&&!attempt)setStatus(outcome==='ready'?'ready':'failed');});
      }
    });
    return ()=>{
      window.clearInterval(interval);window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',resume);stop?.();controller.abort();transientLinks.clear();
    };
  },[example,scope,refresh]);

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
      if(command&&[400,403,404,409,422,429].includes(reply.status)){
        retain(scope);setPending(undefined);setCanRetry(false);submitted.current=undefined;shortcuts.current.delete(next.key);setStatus('failed');return;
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
      if(link&&!record.revokedAt)setLinks(previous=>new Map(previous).set(record.shareId,link));
      if(record.revokedAt)setLinks(previous=>{const updated=new Map(previous);updated.delete(record.shareId);return updated;});
      setStatus(result.action==='revoke'||record.revokedAt||link?'confirmed':'no-link');setNow(Date.now());
    }catch{if(!signal.aborted)setStatus('unknown');}
    finally{busy.current=false;}
  }

  async function create(event:FormEvent){
    event.preventDefault();
    if(!selected||pending||busy.current||preparing.current)return;
    const signal=live.current?.signal;
    if(!signal||signal.aborted)return;
    const expiry=period==='calendar'?{at:wallTimeUTC(calendar,useUTC?'UTC':zone)??''}:
      {minutes:period==='custom'?Number(quantity)*(unit==='hours'?60:1440):Number(period)*1440};
    const token=createShareToken(),key=crypto.randomUUID();
    preparing.current=true;
    const digest=await tokenDigest(token).finally(()=>{preparing.current=false;});
    const draft=shareCommand({action:'create',key,assetId:selected.id,version:selected.version,digest,expiry,memo});
    if(signal.aborted)return;
    if(!draft||draft.action!=='create'||'at' in draft.expiry&&Date.parse(draft.expiry.at)<=Date.now()){
      setStatus('invalid');return;
    }
    if(example){
      const at=Date.now(),until='at' in draft.expiry?Date.parse(draft.expiry.at):at+draft.expiry.minutes*60_000;
      if(until-at<60_000||until-at>90*86400_000){setStatus('invalid');return;}
      const shareId=crypto.randomUUID();
      setRecords(list=>[{...selected,shareId,createdAt:new Date(at).toISOString(),expiresAt:new Date(until).toISOString(),revokedAt:null,memo:draft.memo},...list]);
      setLinks(prev=>new Map(prev).set(shareId,'https://share.example.invalid/resume#example-'+shareId));
      setStatus('confirmed');setNow(at);
    }else{
      if(!recipient.current)return;
      shortcuts.current.set(key,recipient.current+recipientSharePath+'#'+token);
      void perform(draft);
    }
    setSelected(undefined);setMemo('');dialog.close();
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

  const shownZone=useUTC?'UTC':zone, currentTime=now??Date.parse(sampleExpired.expiresAt);
  const date=(value:string)=>new Date(value).toLocaleString(locale==='zh'?'zh-CN':'en',{
    timeZone:shownZone,year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short',
  });
  const simulate=records.find(item=>item.shareId===simulation?.record.shareId);
  const preview=simulate&&sampleMedia({slot:'pdf-'+simulate.language,name:simulate.name,version:simulate.version});
  const isActive=(item:ShareRecord)=>shareStatus(item,currentTime)==='active';
  function closePreview(){
    previewLife.current?.abort();previewLife.current=null;setSimulation(undefined);
  }
  useEffect(()=>()=>previewLife.current?.abort(),[]);

  return <section className="pdf-share-owner" aria-labelledby="pdf-share-title">
    <header className="pdf-share-section-title"><div><h2 id="pdf-share-title">{t('简历分享','Résumé sharing')}</h2>
      <p>{example?t('示例体验仅使用合成简历，示例链接无法在外部访问。','This example uses sample résumés. Example links cannot be opened externally.'):
        t('为指定版本的私人 PDF 创建可提前撤销的限时链接。','Create a time-limited, revocable link for a specific private PDF version.')}</p></div></header>
    {status==='loading'&&<p role="status">{t('正在读取分享…','Loading shares…')}</p>}
    {status==='failed'&&<p role="status">{t('未能完成分享操作。请检查文件、权限或有效期。','The share operation could not be completed. Check the file, permissions or expiry.')}</p>}
    {status==='confirmed'&&<p role="status">{t('分享记录已更新。','Share record updated.')}</p>}
    {status==='no-link'&&<p role="status">{t('已确认创建成功。原链接已无法恢复，可撤销后重新创建。','Creation confirmed. The original link is unavailable. Revoke it and create a new link if needed.')}</p>}
    {status==='abandoned'&&<p role="status">{t('已结束原请求，未创建或更改分享。','The original request is closed. No share was created or changed.')}</p>}
    {pending&&<div className="pdf-share-actions" role="status"><span>{t('结果待核对。请查询原请求。','Result pending. Check the original request.')}</span>
      <button type="button" className="media-button" onClick={()=>void perform()}>{t('核对原请求','Check original request')}</button>
      {canRetry&&<button type="button" className="media-button" onClick={()=>void perform(submitted.current)}>{t('用原请求重试','Retry original request')}</button>}
      <button type="button" className="media-button media-button-subtle" onClick={()=>void perform(undefined,true)}>
        {t('结束未提交请求','Close if uncommitted')}</button></div>}
    <ul className="pdf-share-list">{assets.map(file=><li key={file.id}><div className="pdf-share-file">
      <strong>{file.name}</strong><small>{file.language==='zh'?t('中文简历','Chinese résumé'):t('英文简历','English résumé')} · {t('文件版本','Version')} {file.version}</small>
      </div><button type="button" className="media-button" disabled={!!pending} aria-haspopup="dialog"
        onClick={event=>{setSelected(file);setPeriod('7');setMemo('');setStatus('ready');dialog.show(event);}}>
        {t('分享链接','Share link')}</button></li>)}</ul>
    {!assets.length&&status==='ready'&&<p>{t('上传并验证 PDF 后即可创建分享。','Upload and verify a PDF to create a share.')}</p>}
    <h3>{t('分享记录','Share links')}</h3>
    {!records.length&&<p>{t('还没有分享记录。','No share links yet.')}</p>}
    <ul className="pdf-share-list">{records.map(item=>{
      const state=shareStatus(item,currentTime),link=links.get(item.shareId);
      const labels={active:t('有效','Active'),expired:t('已过期','Expired'),revoked:t('已撤销','Revoked')};
      return <li key={item.shareId}><div className="pdf-share-file">
        <strong>{item.name} <span className="pdf-share-state" data-state={state}>{labels[state]}</span></strong>
        <small>{t('固定文件版本','Pinned version')} {item.version}</small>
        <small>{t('创建','Created')} {date(item.createdAt)} · {t('失效','Expires')} {date(item.expiresAt)}</small>
        {item.memo&&<small>{item.memo}</small>}</div>
        <div className="pdf-share-actions">
          {example&&<button type="button" className="media-button" onClick={()=>{
            closePreview();
            const lifetime=new AbortController();previewLife.current=lifetime;setSimulation({record:item,lifetime});
          }}>{t('接收方预览','Recipient preview')}</button>}
          {isActive(item)&&link&&<button type="button" className="media-button" onClick={()=>void (navigator.clipboard?.writeText(link)??Promise.reject()).then(
            ()=>setCopy(t('链接已复制。','Link copied.')),()=>setCopy(t('无法复制，请从下方链接框手动复制。','Clipboard unavailable. Copy this link manually.')))}>
            {t('复制链接','Copy link')}</button>}
          {isActive(item)&&<button type="button" className="media-button media-button-subtle" disabled={!!pending} aria-haspopup="dialog"
            onClick={event=>{setRevoke(item);dialog.show(event);}}>{t('撤销','Revoke')}</button>}
        </div>
        {isActive(item)&&link&&<input className="pdf-share-copy" readOnly autoComplete="off" aria-label={t('分享链接地址','Share URL')} value={link}/>}
        {isActive(item)&&!link&&!example&&<small>{t('原链接仅在创建时显示。可为此版本重新创建。','The original link is shown at creation. You can create a new link for this version.')}</small>}
      </li>;
    })}</ul>
    {copy&&<p role="status">{copy}</p>}
    {dialog.open&&selected&&<FileDialog title={t('创建简历分享','Create résumé share')} close={()=>{setSelected(undefined);dialog.close();}} className="pdf-share-confirm">
      <form onSubmit={event=>void create(event)}>
        <p><strong>{selected.name}</strong><br/><small>{t('固定文件版本','Pinned version')} {selected.version}</small></p>
        <label>{t('有效期','Expires after')}<select value={period} onChange={e=>setPeriod(e.target.value)} data-dialog-focus>
          {sharePresets.map(days=><option key={days} value={days}>{locale==='zh'?days+' 天':days+(days===1?' day':' days')}</option>)}
          <option value="custom">{t('自定义时长','Custom duration')}</option>
          <option value="calendar">{t('指定日期和时间','Specific date and time')}</option>
        </select></label>
        {period==='custom'&&<div className="pdf-share-duration">
          <label>{t('时长','Duration')}<input type="number" min="1" step="1" required value={quantity} onChange={e=>setQuantity(e.target.value)}/></label>
          <label>{t('单位','Unit')}<select value={unit} onChange={e=>setUnit(e.target.value)}><option value="hours">{t('小时','Hours')}</option>
            <option value="days">{t('天','Days')}</option></select></label></div>}
        {period==='calendar'&&<>
          <label>{t('失效日期和时间','Expiry date and time')}<input type="datetime-local" step="60" required value={calendar} onChange={e=>setCalendar(e.target.value)}/></label>
          <label>{t('时区','Time zone')}<select value={useUTC?'utc':'local'} onChange={e=>setUseUTC(e.target.value==='utc')}>
            <option value="local">{zone}</option><option value="utc">UTC</option></select></label></>}
        <label>{t('备注（可选）','Note (optional)')}<input value={memo} maxLength={120} onChange={e=>setMemo(e.target.value)} placeholder={t('例如公司或岗位','Company or role')}/></label>
        <p>{t('任何持有链接的人都可以查看和下载此 PDF，链接也可能被转发。','Anyone with the link can view and download this PDF. The link can be forwarded.')}</p>
        {status==='invalid'&&<p role="alert">{t('日期或时长无效。请检查是否为未来时间，夏令时切换时可改用 UTC。','Invalid date or duration. Choose a future time. Use UTC if your local time is repeated or skipped.')}</p>}
        <div className="pdf-share-actions"><button type="button" className="media-button" onClick={()=>{setSelected(undefined);dialog.close();}}>{t('取消','Cancel')}</button>
          <button type="submit" className="media-button media-button-primary">{t('确认创建','Create share')}</button></div>
      </form>
    </FileDialog>}
    {dialog.open&&revoke&&<FileDialog title={t('撤销此分享？','Revoke this share?')} close={()=>{setRevoke(undefined);dialog.close();}} className="pdf-share-confirm">
      <p>{t('撤销后旧链接无法发起新的读取。已经下载的副本无法收回。','After revocation this link cannot make new reads. Downloaded copies cannot be recalled.')}</p>
      <div className="pdf-share-actions"><button type="button" className="media-button" data-dialog-focus onClick={()=>{setRevoke(undefined);dialog.close();}}>{t('取消','Cancel')}</button>
        <button type="button" className="media-button media-delete-confirm" onClick={confirmRevocation}>{t('确认撤销','Revoke share')}</button></div>
    </FileDialog>}
    {simulate&&simulation&&<aside className="pdf-share-demo" aria-label={t('接收方示例','Recipient example')}>
      <button type="button" className="media-button" onClick={closePreview}>{t('关闭接收方预览','Close recipient preview')}</button>
      <p className="pdf-share-brand">Example CV</p><h3>{t('接收方示例','Recipient example')}</h3>
      {preview&&isActive(simulate)?
        <PdfShareDocument lifetime={simulation.lifetime} file={{name:simulate.name,expiresAt:simulate.expiresAt,load:signal=>renderSampleMedia(preview,signal)}}/>:
        <p role="status">{t('此分享已过期或被撤销。','This share has expired or been revoked.')}</p>}
    </aside>}
  </section>;
}
