'use client';

import {useEffect,useRef,useState} from 'react';
import type {OwnerPublication} from '../../lib/publication/owner-contract';
import type {PublicationAction} from '../../lib/publication/model';
import type {usePublicationCandidate} from './use-publication-candidate';
import {useUiLocale} from './ui-locale';
import './publication-panel.css';

type Controller=ReturnType<typeof usePublicationCandidate>;
type Intent={action:PublicationAction;reviewed:OwnerPublication};

export function LivePublicationPanel({controller,dirty,onPreview}:{controller:Controller;dirty:boolean;onPreview:()=>void}){
  const {read,pending,result}=controller;
  const {locale}=useUiLocale();
  const text=(zh:string,en:string)=>locale==='zh'?zh:en;
  const [intent,setIntent]=useState<Intent>();
  const [confirmed,setConfirmed]=useState(false);
  const reviewHeading=useRef<HTMLHeadingElement>(null);
  const back=useRef<HTMLButtonElement>(null);
  const panel=useRef<HTMLElement>(null);

  useEffect(()=>{
    if(!intent)return;
    reviewHeading.current?.focus();
    const element=panel.current;
    const escape=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){
        event.preventDefault();
        event.stopPropagation();
        back.current?.click();
      }
    };
    element?.addEventListener('keydown',escape);
    return ()=>element?.removeEventListener('keydown',escape);
  },[intent]);

  function cancel(){
    setIntent(undefined);setConfirmed(false);
    requestAnimationFrame(()=>panel.current?.querySelector<HTMLElement>('#live-publication-heading')?.focus());
  }

  const actions={
    publish:text('首次发布','Publish for the first time'),update:text('更新发布','Publish update'),
    withdraw:text('撤回发布','Withdraw publication'),republish:text('重新发布','Republish'),
  };
  const status=read.state==='ready'?read.data.status:read.state;
  const statuses={
    loading:text('正在读取发布状态','Reading publication status'),
    denied:text('没有当前站点的发布资格','Publishing permission is unavailable for this website'),
    unavailable:text('暂时无法确认发布状态','Publication status cannot be confirmed'),
    'no-site':text('此账户还没有网站','This account has no website'),
    unpublished:text('未发布','Unpublished'),published:text('已发布','Published'),
    'pending-update':text('已发布 · 有待发布变化','Published · Saved changes pending'),
    withdrawn:text('已撤回','Withdrawn'),
  };
  const outcomes={
    confirmed:text('持久回执已确认。','The durable receipt is confirmed.'),
    conflict:text('已保存稿件或发布状态发生变化，请重新检查。','The saved draft or publication changed. Review it again.'),
    denied:text('当前发布资格已失效。','Publishing permission is unavailable.'),
    unsent:text('浏览器暂时无法保留操作原键。未发出操作。','The browser could not retain the operation key. No operation was sent.'),
  };
  const active=read.state==='ready'&&read.data.preview.state==='ready';
  const next=read.state==='ready'?({unpublished:'publish','pending-update':'update',withdrawn:'republish',published:null} as const)[read.data.status]:null;
  function submit(review:Intent){
    if(read.state!=='ready'||read.data.siteId!==review.reviewed.siteId||pending||!confirmed)return;
    const {revision:publicationRevision,siteId,savedBasis:expected}=review.reviewed;
    const requestId=crypto.randomUUID();
    if(review.action==='withdraw')void controller.submit({siteId,command:{action:'withdraw',requestId,publicationRevision}});
    else void controller.submit({siteId,command:{action:'publish',requestId,publicationRevision,expected,snapshotId:null}});
    cancel();
  }

  return <section ref={panel} className="publication-panel" aria-labelledby="live-publication-heading">
    <header className="publication-title"><div>
      <h3 id="live-publication-heading" tabIndex={-1}>{text('预览与发布','Preview & publish')}</h3>
      <p role="status">{statuses[status]}</p>
    </div>{!intent&&<button type="button" className="dashboard-action dashboard-action-text" onClick={controller.reload}>
      {text('重新读取状态','Refresh status')}</button>}</header>
    {dirty&&<p className="publication-notice">{text('编辑器有未保存修改。发布只使用下方已保存内容。','The editor has unsaved changes. Publishing uses the saved content below.')}</p>}
    {result&&<p role="status">{outcomes[result]}</p>}
    {pending&&<div className="publication-card" aria-live="polite">
      <h4>{pending.state==='unknown'?text('操作结果待核对','Publication result is unconfirmed'):pending.state==='checking'?
        text('正在核对持久回执','Checking the durable receipt'):text('正在办理发布操作','Submitting publication operation')}</h4>
      {pending.state==='unknown'&&<button type="button" data-publication-lookup onClick={controller.check} className="dashboard-action dashboard-action-secondary">
        {text('用原操作核对','Check original operation')}</button>}
    </div>}
    {read.state==='ready'&&!intent&&<section className="publication-card">
      <h4>{text('已验证公开地址','Verified public address')}</h4>
      <p>{read.data.verifiedOrigin?<code>{read.data.verifiedOrigin}</code>:
        text('当前没有可用的已验证地址。','A verified address is currently unavailable.')}</p>
      <div className="publication-actions">
        {next&&<button type="button" className="dashboard-action dashboard-action-primary" disabled={!read.data.verifiedOrigin||!!pending}
          onClick={()=>setIntent({action:next,reviewed:read.data})}>{actions[next]}</button>}
        {active&&<button type="button" className="dashboard-action dashboard-action-secondary" onClick={onPreview}>
          {text('查看已发布快照','View published snapshot')}</button>}
        {active&&<button type="button" className="dashboard-action dashboard-action-text" disabled={!!pending}
          onClick={()=>setIntent({action:'withdraw',reviewed:read.data})}>{actions.withdraw}</button>}
      </div>
    </section>}
    {intent&&read.state==='ready'&&<section className="publication-card" aria-labelledby="live-publication-review">
      <h4 id="live-publication-review" tabIndex={-1} ref={reviewHeading}>{actions[intent.action]}</h4>
      {intent.action==='withdraw'?<p>{text('此网站的公开访问将停止。已保存稿件、历史和受保护的文件引用继续保留。独立 PDF 分享仍依自身授权处理。',
        'Public access to this website will stop. Saved drafts, history and protected file references remain. Independent PDF shares use their own authorization.')}</p>:
        <dl className="publication-facts">
          <div><dt>{text('网站归属','Website ownership')}</dt><dd>{text('当前账户的已验证站点','Verified website of this account')}</dd></div>
          <div><dt>{text('已保存来源','Saved source')}</dt><dd>{text('已通过授权读取的栏目修订','Authorized saved section revisions')} · {text('简介','Introduction')} {intent.reviewed.savedBasis.introduction}</dd></div>
          <div><dt>{text('中英文公开内容','Chinese and English public content')}</dt><dd>
            {(['zh','en'] as const).map(lang=><div lang={lang} key={lang}><strong>{intent.reviewed.review[lang].name}</strong>
              <p>{intent.reviewed.review[lang].introduction}</p></div>)}
          </dd></div>
          <div><dt>{text('公开地址','Public address')}</dt><dd><code>{intent.reviewed.verifiedOrigin}</code></dd></div>
          <div><dt>{text('头像、项目图片及 PDF','Avatar, project images and PDFs')}</dt>
            <dd>{text('当前方案仅公开姓名和简介。私人文件保持私有。','This release exposes the name and introduction only. Files remain private.')}</dd></div>
        </dl>}
      <label className="publication-confirm"><input type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/>
        {text('我已检查并确认本次操作','I have reviewed and confirm this operation')}</label>
      <div className="publication-actions">
        <button ref={back} type="button" className="dashboard-action dashboard-action-secondary" onClick={cancel}>{text('取消','Cancel')}</button>
        <button type="button" className="dashboard-action dashboard-action-primary" disabled={!confirmed||!!pending}
          onClick={()=>submit(intent)}>{actions[intent.action]}</button>
      </div>
    </section>}
  </section>;
}
