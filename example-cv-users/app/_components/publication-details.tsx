'use client';

import {useState} from 'react';
import type {PublicationState} from '../../lib/publication/model';
import {publicationHistoryHref} from '../../lib/history/publication-location';
import {WorkspaceLink} from './workspace-link';
import {useUiLocale} from './ui-locale';

export function PublicationDetails({address,example=false}:{address?:string|null;example?:boolean}){
  const {locale}=useUiLocale();
  const text=(zh:string,en:string)=>locale==='zh'?zh:en;
  const [copyResult,setCopyResult]=useState<{address:string;success:boolean}>();
  const options=[
    [text('平台默认子域名','Platform subdomain'),text('尚未分配','Not assigned')],
    [text('自定义域名','Custom domain'),text('尚未绑定','Not connected')],
    [text('平台域名服务（付费）','Managed domain service (paid)'),text('后续开放','Planned')],
  ];
  return <>
    <div className="publication-details">
      <section aria-label={text('网站地址','Website address')}>
        <h3>{text('网站地址','Website address')}</h3>
        {address?<div className="publication-address">
          <code>{address}</code>
          <button type="button" className="dashboard-action dashboard-action-text" onClick={async ()=>{
            try {await navigator.clipboard.writeText(address);setCopyResult({address,success:true});}
            catch {setCopyResult({address,success:false});}
          }}>{text('复制地址','Copy address')}</button>
          {copyResult?.address===address&&<span role="status">{copyResult.success?text('已复制','Copied'):text('复制失败','Copy failed')}</span>}
        </div>:<p>{example?text('网站地址尚未配置','Website address has not been configured'):
          text('暂无已验证的网站地址','No verified website address')}</p>}
        <details className="publication-domain-options">
          <summary>{text('地址选项','Address options')}</summary>
          <dl>{options.map(([name,status])=><div key={name}><dt>{name}</dt><dd>{address?text('在此处不可设置','Not configurable here'):status}</dd></div>)}</dl>
        </details>
      </section>
      <section aria-label={text('访客可以看到的内容','What visitors can see')}>
        <h3>{text('访客可以看到的内容','What visitors can see')}</h3>
        <p>{text('当前仅支持公开中英文姓名及个人简介。','Only the name and introduction in Chinese and English can currently be published.')}</p>
        <p>{text('完整快照仅供内部预览。其他栏目、头像、项目图片及 PDF 尚未开放给访客。',
          'Full snapshots are for internal review. Other sections, avatars, project images and PDFs are unavailable to visitors.')}</p>
      </section>
    </div>
    <PublicationHistoryLinks example={example}/>
  </>;
}

export function PublicationHistoryLinks({example=false,liveAvailable=true}:{example?:boolean;liveAvailable?:boolean}){
  const {locale}=useUiLocale();
  const text=(zh:string,en:string)=>locale==='zh'?zh:en;
  return <div className="publication-history">
      <div><h3>{text('发布历史','Publication history')}</h3>
        <p>{example?text('体验固定的发布历史示例。','Explore a fixed sample of publication history.'):
          liveAvailable?text('已确认发布的活动和版本可在历史记录中查看。','View confirmed publication activity and versions in History.'):
          text('发布历史读取尚未开放。已有真实发布记录不受影响，不显示示例数据。','Live publication history is not yet available. Existing records are preserved; no sample data is shown.')}</p>
      </div>
      <div className="publication-history-links">
        <WorkspaceLink className="dashboard-action dashboard-action-secondary" href={publicationHistoryHref('activity')}>
          {text('发布记录','Publication activity')}
        </WorkspaceLink>
        <WorkspaceLink className="dashboard-action dashboard-action-secondary" href={publicationHistoryHref('versions')}>
          {text('已发布版本','Published versions')}
        </WorkspaceLink>
      </div>
    </div>;
}

export function PublicationStatusCopy({status}:{status:PublicationState}){
  const {locale}=useUiLocale();
  const descriptions={
    unpublished:['网站内容目前仅供你自己查看。','Your website is currently visible only to you.'],
    published:['访客看到的是当前发布版本。','Visitors see the current published version.'],
    'pending-update':['已保存的内容有变化。访客仍看到上一次发布的版本。','Your saved content has changed. Visitors still see the last published version.'],
    withdrawn:['网站已停止公开访问。私人草稿和历史仍然保留。','Public access has ended. Your private drafts and history are still available.'],
  };
  return <p className="publication-state-copy">{descriptions[status][locale==='zh'?0:1]}</p>;
}
