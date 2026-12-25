'use client';

import {useLayoutEffect,useRef} from 'react';
import type {ExamplePublication} from '../../lib/publication/model';
import {FullPublicationPanel} from './full-publication-panel';
import {LivePublicationPanel} from './live-publication-panel';
import {PublicationPanel} from './publication-panel';
import type {usePublicationCandidate} from './use-publication-candidate';
import {useUiLocale} from './ui-locale';
import {TextSiteRelease} from './text-site-release';
import {PublicationHistoryLinks} from './publication-details';
import {WorkspaceLink} from './workspace-link';
import type {PreviewSource} from './site-preview-dialog';

export function PublicationWorkspace({controller,example,onExample,dirty,onPreview,fullScope,ownerPublication}:{
  fullScope?:string;
  ownerPublication?:{scope:string;siteId?:string;history:boolean};
  controller?:ReturnType<typeof usePublicationCandidate>;
  example?:ExamplePublication;
  onExample:(example:ExamplePublication)=>void;
  dirty:boolean;
  onPreview:(source:PreviewSource)=>void;
}){
  const {locale}=useUiLocale();
  const text=(zh:string,en:string)=>locale==='zh'?zh:en;
  const heading=useRef<HTMLHeadingElement>(null);
  useLayoutEffect(()=>heading.current?.focus({preventScroll:true}),[]);
  return <div className="publication-workspace" data-publication-workspace>
    <header className="publication-workspace-heading">
      <div>
        <h1 ref={heading} tabIndex={-1}>{text('预览与发布','Preview & publish')}</h1>
        <p>{text('检查已保存的内容，管理网站发布。','Review saved content and manage your website publication.')}</p>
      </div>
      <button type="button" className="dashboard-action dashboard-action-secondary" aria-haspopup="dialog" onClick={()=>onPreview('local')}>
        {text('完整预览','Full preview')}
      </button>
    </header>
    {ownerPublication?<>{ownerPublication.siteId?<TextSiteRelease key={ownerPublication.scope+ownerPublication.siteId}
        scope={ownerPublication.scope} siteId={ownerPublication.siteId} persistent privateReview publicationView/>:
        <p role="status">{text('当前无法确认本站的发布状态。','Publication status cannot be confirmed for this website.')} <WorkspaceLink href="/dashboard/website">{text('我的网站','My website')}</WorkspaceLink></p>}
      <PublicationHistoryLinks liveAvailable={ownerPublication.history}/>
    </>:fullScope?<FullPublicationPanel scope={fullScope} dirty={dirty}/>:controller?<LivePublicationPanel controller={controller} dirty={dirty} onPreview={onPreview}/>:
      example?<PublicationPanel example={example} onExample={onExample} dirty={dirty} onPreview={onPreview}/>:
        <p role="status">{text('真实发布服务尚未开放。','Live publishing is unavailable.')}</p>}
  </div>;
}
