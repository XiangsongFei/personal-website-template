'use client';

import {useEffect,useState,type FormEvent} from 'react';
import {sharePresets,wallTimeUTC,type ShareAsset,type ShareExpiry} from '../../lib/pdf-share/contract';
import {FileDialog} from './local-file-dialog';
import {formatShareTime} from './pdf-share-recipient';
import {useUiLocale} from './ui-locale';

export function ShareCreateDialog({assets,initial,example,close,onSubmit,onEdit,problem,pending,clock}:{
  assets:readonly ShareAsset[];initial:ShareAsset;example:boolean;close:()=>void;
  onSubmit:(asset:ShareAsset,expiry:ShareExpiry,memo:string)=>void;onEdit:()=>void;problem?:'invalid'|'limited';pending:boolean;clock:()=>number;
}){
  const {locale}=useUiLocale(),t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const [assetId,setAssetId]=useState(initial.id);
  const [period,setPeriod]=useState('7');
  const [quantity,setQuantity]=useState('12');
  const [unit,setUnit]=useState<'hours'|'days'>('hours');
  const [calendar,setCalendar]=useState('');
  const [useUTC,setUseUTC]=useState(false);
  const [memo,setMemo]=useState('');
  const [estimateStart,setEstimateStart]=useState(clock);
  const localZone=Intl.DateTimeFormat().resolvedOptions().timeZone??'UTC';
  const zone=useUTC?'UTC':localZone;
  useEffect(()=>{
    function tick(){setEstimateStart(clock());}
    const timer=window.setInterval(tick,30_000);
    window.addEventListener('focus',tick);
    return ()=>{window.clearInterval(timer);window.removeEventListener('focus',tick);};
  },[clock]);
  const selected=assets.find(file=>file.id===assetId);
  const expiry:ShareExpiry=period==='calendar'?{at:wallTimeUTC(calendar,zone)??''}:
    {minutes:period==='custom'?Number(quantity)*(unit==='hours'?60:1440):Number(period)*1440};
  const estimate='at' in expiry?Date.parse(expiry.at):estimateStart+expiry.minutes*60_000;
  const estimatedAt=Number.isFinite(estimate)&&Math.abs(estimate)<=8.64e15?new Date(estimate).toISOString():undefined;

  const revise=(change:()=>void)=>()=>{change();onEdit();};
  function submit(event:FormEvent){
    event.preventDefault();
    if(selected)onSubmit(selected,expiry,memo);
  }
  return <FileDialog title={t('创建简历分享','Create résumé share')} close={close} className="pdf-share-confirm">
    <form onSubmit={submit} onChange={onEdit}>
      <label htmlFor="share-file">{t('PDF 文件','PDF file')}
        <span className="pdf-share-select"><select id="share-file" value={assetId} onChange={e=>setAssetId(e.target.value)} data-dialog-focus>
          {assets.map(file=><option key={file.id} value={file.id}>{file.name} · {file.language==='zh'?t('中文','Chinese'):t('英文','English')}</option>)}
        </select></span>
      </label>
      {selected&&!example&&<details className="pdf-share-details"><summary>{t('固定文件版本','Pinned file version')}</summary>
        <code>{selected.version}</code>
      </details>}
      <fieldset>
        <legend>{t('有效期','Expires after')}</legend>
        <div className="pdf-share-chips">
          {sharePresets.map(days=><button key={days} type="button" className="media-button" aria-pressed={period===String(days)} onClick={revise(()=>setPeriod(String(days)))}>
            {locale==='zh'?days+' 天':days+(days===1?' day':' days')}
          </button>)}
          <button type="button" className="media-button" aria-pressed={period==='custom'} onClick={revise(()=>setPeriod('custom'))}>{t('自定义时长','Custom duration')}</button>
          <button type="button" className="media-button" aria-pressed={period==='calendar'} onClick={revise(()=>setPeriod('calendar'))}>{t('指定日期和时间','Specific date and time')}</button>
        </div>
      </fieldset>
      {period==='custom'&&<div className="pdf-share-duration">
        <label>{t('时长','Duration')}<input type="number" min="1" step="1" required value={quantity} onChange={e=>setQuantity(e.target.value)}/></label>
        <fieldset>
          <legend>{t('单位','Unit')}</legend>
          <div className="pdf-share-chips"><button type="button" className="media-button" aria-pressed={unit==='hours'} onClick={revise(()=>setUnit('hours'))}>{t('小时','Hours')}</button>
            <button type="button" className="media-button" aria-pressed={unit==='days'} onClick={revise(()=>setUnit('days'))}>{t('天','Days')}</button></div>
        </fieldset>
      </div>}
      {period==='calendar'&&<div className="pdf-share-duration">
        <label>{t('失效日期和时间','Expiry date and time')}<input type="datetime-local" step="60" required value={calendar} onChange={e=>setCalendar(e.target.value)}/></label>
        <fieldset>
          <legend>{t('时区','Time zone')}</legend>
          <div className="pdf-share-chips"><button type="button" className="media-button" aria-pressed={!useUTC} onClick={revise(()=>setUseUTC(false))}>{t('本地','Local')} · {localZone}</button>
            <button type="button" className="media-button" aria-pressed={useUTC} onClick={revise(()=>setUseUTC(true))}>UTC</button></div>
        </fieldset>
      </div>}
      {estimatedAt&&<p className="pdf-share-expiry">{t('预计失效','Estimated expiry')} · <time dateTime={estimatedAt}>{formatShareTime(estimatedAt,locale,zone)}</time></p>}
      <label>{t('备注（可选）','Note (optional)')}<input value={memo} maxLength={120} onChange={e=>setMemo(e.target.value)} placeholder={t('例如公司或岗位','Company or role')}/></label>
      <p className="pdf-share-limit">{example?
        t('示例范围为 1 分钟至 90 天，最多 30 条有效分享及 200 条记录。','Examples allow 1 minute to 90 days, up to 30 active links and 200 records.'):
        t('当前候选默认范围为 1 分钟至 90 天、30 条有效分享及 200 条记录，以服务端校验为准。','Candidate defaults are 1 minute to 90 days, 30 active links and 200 records. The service applies workspace limits.')}</p>
      <p className="pdf-share-limit">{t('链接可被转发，持有者可查看和下载 PDF。已下载的副本无法收回。','Anyone with the link can view, download or forward it. Downloaded copies cannot be recalled.')}</p>
      {problem&&<p role="alert" className="pdf-share-error">{problem==='limited'?
        t('已达到当前分享数量上限。','The current share limit has been reached.'):
        t('有效期或备注无效。请检查时长及未来日期，夏令时切换时可改用 UTC。','Check the duration, future expiry and note. Use UTC if local time is repeated or skipped.')}</p>}
      <div className="pdf-share-actions pdf-share-dialog-actions">
        <button type="button" className="media-button" onClick={close}>{t('取消','Cancel')}</button>
        <button type="submit" className="media-button media-button-primary" disabled={!selected||pending}>{t('确认创建','Create share')}</button>
      </div>
    </form>
  </FileDialog>;
}
