'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import {actionFor,changeExample,domainExamples,exampleDraft,initialExample,type ExamplePublication,type PublicationAction} from '../../lib/publication/model';
import {useUiLocale} from './ui-locale';
import './publication-panel.css';

export function PublicationPanel({example,onExample,dirty,onPreview}:{
  example:ExamplePublication|null;onExample:(value:ExamplePublication|null)=>void;dirty:boolean;onPreview:()=>void;
}){
  const {locale}=useUiLocale();
  const text=(zh:string,en:string)=>locale==='zh'?zh:en;
  const [action,setAction]=useState<PublicationAction>();
  const [confirmed,setConfirmed]=useState(false);
  const heading=useRef<HTMLHeadingElement>(null);
  const opener=useRef<PublicationAction|undefined>(undefined);
  const panel=useRef<HTMLElement>(null);
  const next=example&&actionFor(example);
  useEffect(()=>{if(action)heading.current?.focus();},[action]);
  const title={
    publish:text('首次发布','Publish for the first time'),
    update:text('更新发布','Publish update'),
    withdraw:text('撤回发布','Withdraw publication'),
    republish:text('重新发布','Republish'),
  } as const;
  const cancel=useCallback(()=>{
    setAction(undefined);setConfirmed(false);
    requestAnimationFrame(()=>(panel.current?.querySelector<HTMLElement>(`[data-publication-action="${opener.current}"]`) ??
      panel.current?.querySelector<HTMLElement>('#publication-heading'))?.focus());
  },[]);
  useEffect(()=>{
    if(!action)return;
    const element=panel.current;
    const escape=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();cancel();}
    };
    element?.addEventListener('keydown',escape);
    return ()=>element?.removeEventListener('keydown',escape);
  },[action,cancel]);
  return <section ref={panel} className="publication-panel" aria-labelledby="publication-heading">
    <header className="publication-title">
      <div><h3 id="publication-heading" tabIndex={-1}>{text('预览与发布','Preview & publish')}</h3>
        <p>{text('真实发布服务尚未开放，当前无法确认真实发布状态。','Live publishing is unavailable. The real publication status cannot be confirmed.')}</p></div>
      {example?<button className="dashboard-action dashboard-action-text" type="button" onClick={()=>{cancel();onExample(null);}}>
        {text('结束示例','End example')}</button>:<button className="dashboard-action dashboard-action-secondary" type="button"
        onClick={()=>onExample(initialExample)}>{text('开始发布示例','Start publishing example')}</button>}
    </header>
    {dirty&&<p className="publication-notice" role="status">{text('编辑器有未保存修改。发布只使用已保存内容，示例不会保存或覆盖你的草稿。',
      'The editor has unsaved changes. Publishing uses saved content. The example leaves your draft as it is.')}</p>}
    {example&&<div className="publication-card">
      <p className="publication-example">{text('示例模式 · 操作不会真正发布网站','Example mode · Actions do not publish a website')}</p>
      <h4 role="status">{example.active?next==='update'?text('已发布 · 有待发布变化','Published · Saved changes pending'):
        text('已发布','Published'):example.revision?text('已撤回','Withdrawn'):text('未发布','Unpublished')}</h4>
      {example.active&&<p>{text('示例发布版本','Example publication revision')} {example.revision}</p>}
      {!action&&<div className="publication-actions">
        {next&&<button type="button" data-publication-action={next} className="dashboard-action dashboard-action-primary" onClick={()=>{opener.current=next;setAction(next);}}>{title[next]}</button>}
        {example.active&&<button type="button" data-publication-preview className="dashboard-action dashboard-action-secondary" onClick={onPreview}>{text('查看示例快照','View example snapshot')}</button>}
        {example.active&&!next&&example.savedRevision===1&&<button type="button" data-publication-simulate className="dashboard-action dashboard-action-secondary"
          onClick={()=>onExample({...example,savedRevision:2})}>{text('模拟已保存草稿更新','Simulate a saved draft update')}</button>}
        {example.active&&<button type="button" data-publication-action="withdraw" className="dashboard-action dashboard-action-text" onClick={()=>{opener.current='withdraw';setAction('withdraw');}}>{title.withdraw}</button>}
      </div>}
      {action&&<section className="publication-review" aria-labelledby="publication-confirm-heading">
        <h4 id="publication-confirm-heading" tabIndex={-1} ref={heading}>{action==='withdraw'?title.withdraw:text('发布前检查','Review before publishing')+' · '+title[action]}</h4>
        {action==='withdraw'?<p>{text('网站将停止公开访问。私人草稿、历史版本和受保护的历史文件引用将保留。独立 PDF 分享由其自身授权控制。',
          'The website will stop being public. Private drafts, history and protected file references remain. Independent PDF shares use their own authorization.')}</p>:
          <dl className="publication-facts">
            <div><dt>{text('网站及归属','Website and ownership')}</dt><dd>{text('示例履历 · 示例账户','Example portfolio · Example account')}</dd></div>
            <div><dt>{text('来源','Source')}</dt><dd>{text('已保存的示例草稿','Saved example draft')} {example.savedRevision}</dd></div>
            <div><dt>{text('中英文内容','Chinese and English content')}</dt><dd><span lang="zh">{exampleDraft(example.savedRevision).introduction.record?.translations.zh}</span><br/><span lang="en">{exampleDraft(example.savedRevision).introduction.record?.translations.en}</span></dd></div>
            <div><dt>{text('公开范围','Public visibility')}</dt><dd>{text('此候选仅展示已选快照中的姓名与简介。','This candidate displays only the selected snapshot’s name and introduction.')}</dd></div>
            <div><dt>{text('头像、项目图片及 PDF','Avatar, project images and PDFs')}</dt><dd>{text('无公开附件。私人文件引用不会随网站发布。','No public attachments. Private file references stay private.')}</dd></div>
            <div><dt>{text('公开地址','Public address')}</dt><dd>{text('未验证。示例地址不可使用。','Unverified. The example address is unavailable.')}</dd></div>
          </dl>}
        <label className="publication-confirm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>
          {text('我已检查并确认这是示例操作','I reviewed this and understand it is an example action')}</label>
        <div className="publication-actions">
          <button type="button" className="dashboard-action dashboard-action-secondary" onClick={cancel}>{text('取消','Cancel')}</button>
          <button type="button" className="dashboard-action dashboard-action-primary" disabled={!confirmed}
            onClick={()=>{onExample(changeExample(example,action));cancel();}}>{text('确认示例操作','Confirm example action')}</button>
        </div>
      </section>}
    </div>}
    <section className="publication-card" aria-labelledby="publication-address-heading">
      <h4 id="publication-address-heading">{text('公开地址与域名','Public address and domains')}</h4>
      <p>{text('尚无已验证的公开地址。以下地址仅用于说明。','No public address has been verified. The addresses below are examples.')}</p>
      <dl className="publication-facts">
        {domainExamples.map(value=><div key={value.type}><dt>{value.type==='platform'?text('平台默认子域名','Platform subdomain'):value.type==='custom'?
          text('自定义域名','Custom domain'):text('平台域名服务','Platform domain service')}</dt>
          <dd>{value.example?<code>{value.example}</code>:text('后续开放','Future availability')}</dd></div>)}
      </dl>
    </section>
  </section>;
}
