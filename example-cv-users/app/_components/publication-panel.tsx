'use client';

import {useState} from 'react';
import {actionFor,changeExample,exampleDraft,exampleScenario,exampleStatus,initialExample,publicationStates,type ExamplePublication,type PublicationAction} from '../../lib/publication/model';
import {PublicationDetails,PublicationStatusCopy} from './publication-details';
import {PublicationReview} from './publication-review';
import {useUiLocale} from './ui-locale';
import './publication-panel.css';

export function PublicationPanel({example,onExample,dirty,onPreview}:{
  example:ExamplePublication;onExample:(value:ExamplePublication)=>void;dirty:boolean;onPreview:(source:'saved'|'published')=>void;
}){
  const {locale}=useUiLocale();
  const text=(zh:string,en:string)=>locale==='zh'?zh:en;
  const [action,setAction]=useState<PublicationAction>();
  const [confirmed,setConfirmed]=useState(false);
  const next=actionFor(example);
  const status=exampleStatus(example);
  const labels={
    unpublished:text('未发布','Unpublished'),published:text('已发布','Published'),
    'pending-update':text('待更新','Changes pending'),withdrawn:text('已撤回','Withdrawn'),
  };
  const actions={
    publish:text('发布网站','Publish website'),update:text('更新发布','Publish update'),
    withdraw:text('撤回发布','Withdraw publication'),republish:text('重新发布','Republish'),
  };
  const cancel=()=>{setAction(undefined);setConfirmed(false);};
  const saved=exampleDraft(example.savedRevision);
  return <section className="publication-panel" aria-label={text('示例发布管理','Example publishing')} data-publication-status={status}>
    <div className="publication-scenarios">
      <div><p className="publication-example">{text('示例体验 · 操作不会实际发布网站','Example experience · Actions do not publish a website')}</p>
        <button type="button" className="dashboard-action dashboard-action-text" onClick={()=>onExample(initialExample)}>
          {text('重置示例','Reset example')}
        </button>
      </div>
      <div role="group" aria-label={text('切换示例发布状态','Switch example publication state')}>
        {publicationStates.map(state=><button key={state} type="button" data-publication-scenario={state} aria-pressed={state===status}
          className="dashboard-action publication-scenario" onClick={()=>onExample(exampleScenario(state))}>{labels[state]}</button>)}
      </div>
    </div>
    {dirty&&<p className="publication-notice" role="status">{text('编辑器有未保存修改。示例使用独立的已保存内容，不会覆盖你的草稿。',
      'The editor has unsaved changes. The example uses its own saved content and leaves your draft intact.')}</p>}
    <section className="publication-state" aria-labelledby="example-publication-status">
      <p className="publication-section-label">{text('发布状态','Publication status')}</p>
      <h2 id="example-publication-status" role="status">{labels[status]}</h2>
      <PublicationStatusCopy status={status}/>
      <dl className="publication-summary">
        <div><dt>{text('当前公开版本','Current public version')}</dt><dd>{example.active?
          text('示例发布版本 ','Example publication revision ')+example.revision:text('当前无公开版本','None')}</dd></div>
        <div><dt>{text('已保存内容','Saved content')}</dt><dd>{text('示例草稿修订 ','Example draft revision ')+example.savedRevision}</dd></div>
      </dl>
      <div className="publication-actions">
        {example.active&&<button type="button" className="dashboard-action dashboard-action-secondary" data-publication-preview onClick={()=>onPreview('published')}>
          {text('查看已发布快照','View published snapshot')}
        </button>}
        {status==='withdrawn'&&<button type="button" className="dashboard-action dashboard-action-secondary" onClick={()=>onPreview('saved')}>
          {text('预览已保存内容','Preview saved content')}
        </button>}
        {status==='published'&&example.savedRevision===1&&<button type="button" className="dashboard-action dashboard-action-secondary" data-publication-simulate
          onClick={()=>onExample({...example,savedRevision:2})}>{text('模拟已保存草稿更新','Simulate a saved draft update')}</button>}
        {example.active&&<button type="button" className="dashboard-action dashboard-action-text" data-publication-action="withdraw"
          onClick={event=>{event.currentTarget.focus();setAction('withdraw');}}>{actions.withdraw}</button>}
        {next&&<button type="button" className="dashboard-action dashboard-action-primary" data-publication-action={next}
          onClick={event=>{event.currentTarget.focus();setAction(next);}}>{actions[next]}</button>}
      </div>
    </section>
    <PublicationDetails example/>
    {action&&<PublicationReview title={action==='withdraw'?actions[action]:text('发布前检查 · ','Review before publishing · ')+actions[action]}
      action={actions[action]} confirmed={confirmed} onConfirmChange={setConfirmed} onCancel={cancel}
      onSubmit={()=>{onExample(changeExample(example,action));cancel();}}>
      <p className="publication-example">{text('示例操作不会发布或撤回真实网站。','This example does not publish or withdraw a real website.')}</p>
      {action==='withdraw'?<p>{text('网站的公开访问将停止。私人草稿、历史版本及受保护的文件引用仍会保留。独立 PDF 分享由自身授权控制。',
        'Public access will stop. Private drafts, history and protected file references remain. Independent PDF shares use their own authorization.')}</p>:
        <dl className="publication-facts">
          <div><dt>{text('网站及归属','Website and ownership')}</dt><dd>{text('示例履历 · 示例账户','Example portfolio · Example account')}</dd></div>
          <div><dt>{text('已保存来源','Saved source')}</dt><dd>{text('示例草稿修订 ','Example draft revision ')+example.savedRevision}</dd></div>
          <div><dt>{text('中英文公开内容','Chinese and English public content')}</dt><dd>
            <div lang="zh"><strong>示例履历</strong><p>{saved.introduction.record?.translations.zh}</p></div>
            <div lang="en"><strong>Example portfolio</strong><p>{saved.introduction.record?.translations.en}</p></div>
          </dd></div>
          <div><dt>{text('公开范围','Public visibility')}</dt><dd>{text('仅姓名与简介。头像、项目图片和 PDF 保持私有。',
            'Name and introduction only. Avatars, project images and PDFs stay private.')}</dd></div>
          <div><dt>{text('公开地址','Public address')}</dt><dd>{text('示例尚无已验证地址','The example has no verified address')}</dd></div>
        </dl>}
      {dirty&&<p className="publication-notice">{text('本地未保存修改不会纳入本次示例操作。','Unsaved local changes are excluded from this example.')}</p>}
    </PublicationReview>}
  </section>;
}
