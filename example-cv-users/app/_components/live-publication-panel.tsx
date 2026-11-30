'use client';

import {useState} from 'react';
import {PublicationDetails,PublicationStatusCopy} from './publication-details';
import {PublicationReview} from './publication-review';
import type {OwnerPublication} from '../../lib/publication/owner-contract';
import type {PublicationAction} from '../../lib/publication/model';
import type {usePublicationCandidate} from './use-publication-candidate';
import {useUiLocale} from './ui-locale';
import './publication-panel.css';

type Controller=ReturnType<typeof usePublicationCandidate>;
type Intent={action:PublicationAction;reviewed:OwnerPublication};

export function LivePublicationPanel({controller,dirty,onPreview}:{controller:Controller;dirty:boolean;onPreview:(source:'saved'|'published')=>void}){
  const {read,pending,result}=controller;
  const {locale}=useUiLocale();
  const text=(zh:string,en:string)=>locale==='zh'?zh:en;
  const [intent,setIntent]=useState<Intent>();
  const [confirmed,setConfirmed]=useState(false);
  const cancel=()=>{setIntent(undefined);setConfirmed(false);};

  const actions={
    publish:text('发布网站','Publish website'),update:text('更新发布','Publish update'),
    withdraw:text('撤回发布','Withdraw publication'),republish:text('重新发布','Republish'),
  };
  const status=read.state==='ready'?read.data.status:read.state;
  const statuses={
    loading:text('正在读取发布状态','Reading publication status'),
    denied:text('没有当前站点的发布资格','Publishing permission is unavailable for this website'),
    unavailable:text('暂时无法确认发布状态','Publication status cannot be confirmed'),
    'no-site':text('此账户还没有网站','This account has no website'),
    unpublished:text('未发布','Unpublished'),published:text('已发布','Published'),
    'pending-update':text('待更新','Changes pending'),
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

  return <section className="publication-panel" aria-label={text('实际发布管理','Live publishing')} data-publication-status={status}>
    {dirty&&<p className="publication-notice">{text('编辑器有未保存修改。发布只使用已保存内容。',
      'The editor has unsaved changes. Publishing uses saved content.')}</p>}
    {result&&<p role="status">{outcomes[result]}</p>}
    {pending&&<div className="publication-notice" aria-live="polite">
      <h3>{pending.state==='unknown'?text('操作结果待核对','Publication result is unconfirmed'):pending.state==='checking'?
        text('正在核对持久回执','Checking the durable receipt'):text('正在办理发布操作','Submitting publication operation')}</h3>
      {pending.state==='unknown'&&<button type="button" data-publication-lookup onClick={controller.check} className="dashboard-action dashboard-action-secondary">
        {text('用原操作核对','Check original operation')}</button>}
    </div>}
    <section className="publication-state" aria-labelledby="live-publication-heading">
      <p className="publication-section-label">{text('实际发布状态','Live publication status')}</p>
      <h2 id="live-publication-heading" role="status">{statuses[status]}</h2>
      {read.state==='ready'&&<PublicationStatusCopy status={read.data.status}/>}
      {read.state==='ready'&&<dl className="publication-summary">
        <div><dt>{text('当前公开版本','Current public version')}</dt><dd>{active?read.data.revision:text('当前无公开版本','None')}</dd></div>
        <div><dt>{text('已保存内容','Saved content')}</dt><dd>{text('个人介绍修订 ','Introduction revision ')}{read.data.savedBasis.introduction}</dd></div>
      </dl>}
      <div className="publication-actions">
        <button type="button" className="dashboard-action dashboard-action-text" onClick={controller.reload}>{text('重新读取状态','Refresh status')}</button>
        {active&&<button type="button" className="dashboard-action dashboard-action-secondary" data-publication-preview onClick={()=>onPreview('published')}>
          {text('查看已发布快照','View published snapshot')}</button>}
        {status==='withdrawn'&&<button type="button" className="dashboard-action dashboard-action-secondary" onClick={()=>onPreview('saved')}>
          {text('预览已保存内容','Preview saved content')}</button>}
        {read.state==='ready'&&active&&<button type="button" className="dashboard-action dashboard-action-text" data-publication-action="withdraw" disabled={!!pending}
          onClick={event=>{event.currentTarget.focus();setIntent({action:'withdraw',reviewed:read.data});}}>{actions.withdraw}</button>}
        {read.state==='ready'&&next&&<button type="button" className="dashboard-action dashboard-action-primary" data-publication-action={next} disabled={!read.data.verifiedOrigin||!!pending}
          onClick={event=>{event.currentTarget.focus();setIntent({action:next,reviewed:read.data});}}>{actions[next]}</button>}
      </div>
    </section>
    {read.state==='ready'&&<PublicationDetails address={read.data.verifiedOrigin}/>}
    {intent&&read.state==='ready'&&<PublicationReview
      title={intent.action==='withdraw'?actions.withdraw:text('发布前检查 · ','Review before publishing · ')+actions[intent.action]}
      action={actions[intent.action]} confirmed={confirmed} onConfirmChange={setConfirmed} onCancel={cancel}
      onSubmit={()=>submit(intent)} disabled={!!pending}>
      {intent.action==='withdraw'?<p>{text('此网站的公开访问将停止。已保存稿件、历史和受保护的文件引用继续保留。独立 PDF 分享仍依自身授权处理。',
        'Public access to this website will stop. Saved drafts, history and protected file references remain. Independent PDF shares use their own authorization.')}</p>:
        <dl className="publication-facts">
          <div><dt>{text('网站归属','Website ownership')}</dt><dd>{text('当前账户的已验证站点','Verified website of this account')}</dd></div>
          <div><dt>{text('已保存来源','Saved source')}</dt><dd>{text('已通过授权读取的栏目修订','Authorized saved section revisions')} · {text('简介','Introduction')} {intent.reviewed.savedBasis.introduction}</dd></div>
          <div><dt>{text('中英文公开内容','Chinese and English public content')}</dt><dd>
            {(['zh','en'] as const).map(lang=><div lang={lang} key={lang}><strong>{intent.reviewed.review[lang].name}</strong>
              <p>{intent.reviewed.review[lang].introduction}</p></div>)}
          </dd></div>
          <div><dt>{text('已验证公开地址','Verified public address')}</dt><dd><code>{intent.reviewed.verifiedOrigin}</code></dd></div>
          <div><dt>{text('公开范围','Public visibility')}</dt>
            <dd>{text('仅姓名与简介。头像、项目图片和 PDF 保持私有。',
              'Name and introduction only. Avatars, project images and PDFs stay private.')}</dd></div>
        </dl>}
      {dirty&&<p className="publication-notice">{text('本地未保存修改不会纳入本次操作。','Unsaved local changes are excluded from this operation.')}</p>}
    </PublicationReview>}
  </section>;
}
