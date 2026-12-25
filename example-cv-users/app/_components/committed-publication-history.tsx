'use client';

import {useEffect,useRef,useState} from 'react';
import {watchAccountSession} from '../../lib/account/session-change';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto';
import {resumePreviewSource} from '../../lib/editor/resume-preview-source';
import {publicationHistoryPath,type PublicationHistoryPage,type PublicationHistoryDetail,type PublicationEntry} from '../../lib/publication/committed-history';
import {BEIJING_TIME_ZONE,beijingZoneLabel} from '../../lib/history/reading';
import {publicationHistoryHref,type HistoryTab} from '../../lib/history/publication-location';
import {useUiLocale} from './ui-locale';
import {WorkspaceLink} from './workspace-link';
import {FullSitePreview} from './full-site-preview';
import {PublicationReview} from './publication-review';
import './publication-panel.css';
import '../editor.css';
import './committed-publication-history.css';

export function CommittedPublicationHistory({scope,tab}:{scope:string;tab:HistoryTab}){
  const {locale}=useUiLocale();
  const t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const [language,setLanguage]=useState(locale);
  const [page,setPage]=useState<PublicationHistoryPage>();
  const [detail,setDetail]=useState<PublicationHistoryDetail>();
  const [cursor,setCursor]=useState<number|null>(null);
  const [crumbs,setCrumbs]=useState<(number|null)[]>([]);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState(false);
  const [detailLoading,setDetailLoading]=useState(false);
  const [ended,setEnded]=useState(false);
  const request=useRef(0);
  const detailRequest=useRef(0);
  const canceled=useRef(false);
  const scopeRef=useRef(scope);
  scopeRef.current=scope;
  const aborts=useRef(new Set<AbortController>());
  async function call<T>(action:'history-list'|'history-detail',command:object):Promise<T>{
    const controller=new AbortController();aborts.current.add(controller);
    try{
      const r=await fetch(publicationHistoryPath,{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]),
        headers:{'Content-Type':'application/json',[workspaceScopeHeader]:scope},body:JSON.stringify({action,command})});
      if(r.status===401||r.status===409||r.headers.get(workspaceScopeHeader)!==scope){
        if(scopeRef.current===scope&&!canceled.current){
          ++request.current;++detailRequest.current;setEnded(true);setPage(undefined);setDetail(undefined);setLoading(false);setDetailLoading(false);
        }
        throw Error('session changed');
      }
      if(!r.ok||scopeRef.current!==scope||canceled.current)throw Error('unavailable');
      return await r.json();
    }finally{aborts.current.delete(controller);}
  }
  async function load(before:number|null){
    const id=++request.current;++detailRequest.current;setLoading(true);setError(false);setDetail(undefined);setPage(undefined);setDetailLoading(false);
    try{const data=await call<PublicationHistoryPage>('history-list',{tab,before});
      if(!canceled.current&&id===request.current)setPage(data);
    }catch{if(!canceled.current&&id===request.current)setError(true);}
    finally{if(!canceled.current&&id===request.current)setLoading(false);}
  }
  useEffect(()=>{
    canceled.current=false;
    const stop=watchAccountSession(()=>{
      ++request.current;++detailRequest.current;for(const c of aborts.current)c.abort();
      setEnded(true);setPage(undefined);setDetail(undefined);setLoading(false);setDetailLoading(false);
    },true);
    void load(null);
    return ()=>{canceled.current=true;++request.current;++detailRequest.current;for(const c of aborts.current)c.abort();stop();};
  },[scope,tab]);
  async function open(item:PublicationEntry){
    const id=++detailRequest.current;setDetail(undefined);setError(false);setDetailLoading(true);
    try{const result=await call<PublicationHistoryDetail>('history-detail',{revision:item.revision});
      if(!canceled.current&&id===detailRequest.current&&result.siteId===page?.siteId&&result.entry.revision===item.revision){
        setLanguage(locale);setDetail(result);
      }
    }catch{if(!canceled.current&&id===detailRequest.current)setError(true);}
    finally{if(!canceled.current&&id===detailRequest.current)setDetailLoading(false);}
  }
  const label=(a:PublicationEntry['action'])=>({publish:t('首次发布','First publication'),update:t('更新发布','Published update'),
    withdraw:t('撤回网站','Withdrawal'),republish:t('重新发布','Republication')})[a];
  const fmt=new Intl.DateTimeFormat(locale==='zh'?'zh-CN':'en-GB',{timeZone:BEIJING_TIME_ZONE,dateStyle:'medium',timeStyle:'medium'});
  const time=(at:string)=><time dateTime={at}>{fmt.format(new Date(at))} · {beijingZoneLabel(locale)}</time>;
  const preview=detail&&resumePreviewSource({kind:'saved',snapshot:detail.text},language);
  return <section className="history-workspace committed-publication-history">
    <header className="committed-history-header">
      <h1>{t('历史记录','History')}</h1>
      <WorkspaceLink href="/dashboard/history" className="dashboard-action dashboard-action-text">{t('全部历史记录','All history')}</WorkspaceLink>
    </header>
    <nav className="committed-history-tabs" aria-label={t('发布历史类型','Publication history')}>
      {(['activity','versions'] as const).map(key=><WorkspaceLink key={key} href={publicationHistoryHref(key)}
        aria-current={key===tab?'page':undefined}
        className={'dashboard-action '+(key===tab?'dashboard-action-primary':'dashboard-action-secondary')}>
        {key==='activity'?t('发布记录','Publication activity'):t('已发布版本','Published versions')}</WorkspaceLink>)}
    </nav>
    <p className="history-note">{tab==='activity'?t('记录已确认的发布、更新、撤回和重新发布操作。','Confirmed publication, update, withdrawal and republication activity.'):
      t('查看各版本发布时的公开快照，不包含未发布草稿。','Browse the original public snapshot of each published version, excluding unpublished drafts.')}</p>
    {ended?<p role="status">{t('账户会话已变化，请刷新页面重新验证。','Your account session changed. Refresh to verify again.')}</p>:
      <>{loading?<p role="status">{t('正在读取发布历史…','Loading publication history…')}</p>:null}
      {detailLoading&&<p role="status">{t('正在读取历史版本…','Loading historical version…')}</p>}
      {error&&<p role="alert">{t('暂时无法读取发布历史，请重试。','Publication history is temporarily unavailable. Try again.')}</p>}
      {!loading&&!page&&error&&<button className="dashboard-action" onClick={()=>void load(cursor)}>{t('重试','Retry')}</button>}
      {!loading&&page&&(!page.items.length?<p role="status">{t('暂无已确认的发布记录。','No confirmed publication records yet.')}</p>:
        <ol className="committed-history-list">{page.items.map(item=><li key={item.revision}>
          <div className="committed-history-info">
            <div className="committed-history-row-title">
              <strong>{tab==='activity'?label(item.action):t('发布版本','Publication revision')+' '+item.revision}</strong>
              <span className="committed-history-context">{tab==='activity'?t('发布版本','Publication revision')+' '+item.revision:label(item.action)}</span>
              {item.current&&<span className="committed-history-current">{t('当前发布版本','Current published version')}</span>}
            </div>
            <p className="committed-history-time">{time(item.at)}</p>
            <dl className="committed-history-meta">
              <div><dt>{t('操作时网址','Address at the time')}</dt><dd className="committed-history-address">{item.address}</dd></div>
              {item.action!=='withdraw'&&<div><dt>{t('公开范围','Visibility')}</dt><dd className="committed-history-visibility">
                <span>{t('联系栏目','Contact')} {item.contact?t('公开','Public'):t('私人','Private')}</span>
                <span>{t('邮箱','Email')} {item.email?t('公开','Public'):t('私人','Private')}</span>
                <span>{t('社交链接','Social links')} {item.links?t('公开','Public'):t('私人','Private')}</span>
              </dd></div>}
            </dl>
          </div>{item.action!=='withdraw'&&<button type="button" className="dashboard-action dashboard-action-secondary" disabled={detailLoading} onClick={()=>void open(item)}>{t('查看该版本','View version')}</button>}
        </li>)}</ol>)}
      {page&&(crumbs.length>0||page.next!==null)&&<div className="committed-history-paging">
        {crumbs.length>0&&<button className="dashboard-action dashboard-action-secondary" onClick={()=>{const c=crumbs.at(-1)!;setCrumbs(crumbs.slice(0,-1));setCursor(c);void load(c);}}>{t('上一页','Previous')}</button>}
        {page.next!==null&&<button className="dashboard-action dashboard-action-secondary" onClick={()=>{setCrumbs([...crumbs,cursor]);setCursor(page.next);void load(page.next);}}>{t('下一页','Next')}</button>}
      </div>}</>}
    {!ended&&detail&&preview&&<PublicationReview title={t('发布版本','Published revision')+' '+detail.entry.revision} action="" readOnly confirmed={false}
      onConfirmChange={()=>{}} onSubmit={()=>{}} onCancel={()=>{++detailRequest.current;setDetail(undefined);}}>
      <p>{time(detail.entry.at)} · {t('历史公开快照，仅本人查看，不改变当前网站。','Historical public snapshot, visible here only to you. This does not change your current site.')}</p>
      <FullSitePreview preview={preview.preview} module="profile" fullSite snapshot locale={language} onLocaleChange={setLanguage} appearance={detail.appearance??undefined}/>
    </PublicationReview>}
  </section>;
}
