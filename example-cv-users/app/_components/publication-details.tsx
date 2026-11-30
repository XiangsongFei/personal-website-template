'use client';

import {useState} from 'react';
import {domainExamples} from '../../lib/publication/model';
import {WorkspaceLink} from './workspace-link';
import {useUiLocale} from './ui-locale';

export function PublicationDetails({address,example=false}:{address?:string|null;example?:boolean}){
  const {locale}=useUiLocale();
  const text=(zh:string,en:string)=>locale==='zh'?zh:en;
  const [copyResult,setCopyResult]=useState<{address:string;success:boolean}>();
  const names={
    platform:text('平台默认子域名','Platform subdomain'),
    custom:text('自定义域名','Custom domain'),
    rental:text('平台域名服务（付费）','Managed domain service (paid)'),
  };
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
          <dl>{domainExamples.map(option=><div key={option.type}><dt>{names[option.type]}</dt>
            <dd>{example&&option.example?<>{text('示例','Example')} <code>{option.example}</code></>:
              text('尚未开放','Unavailable')}</dd></div>)}</dl>
        </details>
      </section>
      <section aria-label={text('公开内容','Public content')}>
        <h3>{text('公开内容','Public content')}</h3>
        <p>{text('公开投影仅包含中英文姓名与简介。','The public projection includes the Chinese and English name and introduction only.')}</p>
        <p>{text('完整网站快照供内部预览。头像、项目图片与 PDF 保持私有。',
          'The full website snapshot is for internal preview. Avatars, project images and PDFs stay private.')}</p>
      </section>
    </div>
    <div className="publication-history">
      <div><h3>{text('发布历史','Publication history')}</h3>
        <p>{example?text('示例操作不会写入历史记录。','Example actions do not write history.'):
          text('已确认发布的活动和版本可在历史记录中查看。','View confirmed publication activity and versions in History.')}</p>
      </div>
      <WorkspaceLink className="dashboard-action dashboard-action-text" href="/dashboard/history">
        {text('查看历史发布记录','View publication history')} <span aria-hidden="true">→</span>
      </WorkspaceLink>
    </div>
  </>;
}
