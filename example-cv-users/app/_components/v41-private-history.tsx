'use client';
import {useEffect,useEffectEvent,useRef,useState} from 'react';
import {watchAccountSession} from '../../lib/account/session-change.ts';
import {readPendingText} from '../../lib/editor/pending-text.ts';
import {textSections} from '../../lib/editor/resume-text.ts';
import {createPrivateTextHistoryClient,
  type PrivateTextRestoreCommand,type PrivateTextSection,type PrivateTextPage}
  from '../../lib/history/v41-client.ts';
import {readFilteredFeed,readSectionFeed,type FilteredPage,type FeedSection,type FilteredCursor,type FeedRow} from '../../lib/history/section-feed';
import {BEIJING_TIME_ZONE,beijingDay,beijingZoneLabel,historyDateRange,type DateFilter} from '../../lib/history/reading.ts';
import {isOldHistoryUnavailable,oldActions,oldActionLabel,oldSections,oldSectionLabel,type OldAction,type OldSection} from '../../lib/history/s410-menu';
import {historyCommand} from '../../lib/history/v41-contract.ts';
import {readWorkspaceSnapshot,resetRestoredWorkspaceBaselines,useWorkspaceSnapshot} from './workspace-draft';
import {ActionIcon,Comparison,ContentView,FilterMenu,HistoryActivityLayout,HistoryDialog,HistoryRestoreLayout,HistoryVersionToolbar,usePrivateHistoryView,useOpenPrivateVersions} from './history-workspace';
import {useUiLocale} from './ui-locale';

const sections=['introduction',...textSections] as const;
const emptyFilter={search:'',action:'all' as OldAction,date:'all' as DateFilter,from:'',through:''};
const oldPageSize=6;
type View=Awaited<ReturnType<ReturnType<typeof createPrivateTextHistoryClient>['compare']>>;
type Notice='loading'|'read-error'|'blocked'|'unknown'|'restored'|'unchanged'|'kept';

export function V41PrivateHistory({scope,siteId}:{scope:string;siteId?:string}){
  const privateView=usePrivateHistoryView();
  const openPrivateVersions=useOpenPrivateVersions();
  const [related,setRelated]=useState<FeedRow>();
  const jumpFocus=useRef(false);
  const relatedButton=useRef<HTMLButtonElement>(null);
  const timeline=privateView==='section-timeline';
  const {locale}=useUiLocale();
  const t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const [section,setSection]=useState<FeedSection>('all');
  const [selectedSection,setSelectedSection]=useState<OldSection>('all');
  const [appliedSection,setAppliedSection]=useState<OldSection>('all');
  const [filters,setFilters]=useState(emptyFilter);
  const [applied,setApplied]=useState({search:'',from:'',through:'',action:emptyFilter.action});
  const unsupported=isOldHistoryUnavailable(appliedSection,applied.action,timeline);
  const [cursors,setCursors]=useState<FilteredCursor[]>([]);
  const [page,setPage]=useState<FilteredPage>();
  const [view,setView]=useState<View>();
  const [confirmation,setConfirmation]=useState(false);
  const [showComparison,setShowComparison]=useState(false);
  const [activityRow,setActivityRow]=useState<FeedRow>();
  const [rowSavedAt,setRowSavedAt]=useState<string>();
  const [eventBefore,setEventBefore]=useState<View['historical']>();
  const [notice,setNotice]=useState<Notice>();
  const [pending,setPending]=useState<PrivateTextRestoreCommand>();
  const [closed,setClosed]=useState(false);
  const [checkedMarker,setCheckedMarker]=useState<string>();
  const [busy,setBusy]=useState(false);
  const active=useRef<AbortController|null>(null);
  const lastTab=useRef(privateView);
  const resetOnIdle=useRef(false);
  const snapshot=useWorkspaceSnapshot();
  const pendingKey=siteId?'ecv-v41-history-restore:'+scope+':'+siteId:'';
  const activeSection=view?.raw.section??pending?.section;
  const dirty=Boolean(activeSection&&snapshot?.dirtyModules.includes(activeSection));
  function begin(){
    active.current?.abort();
    const request=new AbortController();
    active.current=request;
    return request;
  }
  useEffect(()=>{
    const stop=watchAccountSession(()=>{
      active.current?.abort();setClosed(true);setPage(undefined);setView(undefined);setPending(undefined);setRelated(undefined);jumpFocus.current=false;
      try{sessionStorage.removeItem(pendingKey);}catch{/* Private content is never persisted by this panel. */}
    },true);
    return ()=>{stop();active.current?.abort();active.current=null;};
  },[pendingKey]);
  useEffect(()=>{
    try{
      if(!pendingKey)return;
      const marker=JSON.parse(sessionStorage.getItem(pendingKey)??'null');
      if(!marker)return;
      const checked=historyCommand(marker);
      if(checked.operation==='restore'&&checked.target===siteId){
        setPending({...checked,operation:'restore'});
        setNotice('unknown');
      }
    }catch{/* Do not interpret malformed or unavailable browser storage as a retry instruction. */}
    finally{setCheckedMarker(pendingKey);}
  },[pendingKey,siteId]);

  // Legacy tabs reset filters and pagination. Never cancel or clear a
  // pending restore to do that: its original reconciliation remains visible.
  useEffect(()=>{
    if(lastTab.current!==privateView){
      lastTab.current=privateView;resetOnIdle.current=true;
      if(privateView!=='versions'){setRelated(undefined);jumpFocus.current=false;}
    }
    if(busy||!resetOnIdle.current)return;
    resetOnIdle.current=false;
    setFilters(emptyFilter);setApplied({action:'all',search:'',from:'',through:''});
    setSelectedSection('all');setAppliedSection('all');setSection('all');
    setPage(undefined);setCursors([]);
    if(!pending){setView(undefined);setConfirmation(false);setNotice(undefined);}
  },[privateView,busy,pending]);

  // Once the activity dialog has unmounted and restored focus, focus the real
  // related revision (including when it is older than the first list page).
  useEffect(()=>{
    if(privateView!=='versions'||!related||!jumpFocus.current||view||busy||closed||pending||(!page&&notice!=='read-error')||!relatedButton.current)return;
    if(resetOnIdle.current)return;
    jumpFocus.current=false;
    relatedButton.current.focus();
  },[privateView,related,view,busy,closed,pending,page,notice]);

  async function list(nextCursors:FilteredCursor[]=[]){
    if(!siteId||closed||active.current||pending||unsupported)return;
    const q=begin();setBusy(true);setNotice('loading');setView(undefined);setConfirmation(false);
    try{
      const read=(raw:Parameters<typeof readSectionFeed>[1])=>readSectionFeed(
        section==='all'?sections:[section],raw,
        (key,before,signal)=>{
          const client=createPrivateTextHistoryClient(scope,siteId,key);
          return timeline?client.listActivity(applied.action==='save'||applied.action==='restore'?applied.action:'all',before,signal)
            :client.list(before,signal);
        },q.signal,oldPageSize);
      const data=await readFilteredFeed(nextCursors.at(-1),read,matchesFilters,q.signal,oldPageSize);
      if(!q.signal.aborted){setPage(data);setCursors(nextCursors);setNotice(undefined);}
    }catch{
      if(!q.signal.aborted){setPage(undefined);setNotice('read-error');}
    }finally{
      if(active.current===q)active.current=null;
      if(!q.signal.aborted){q.abort();setBusy(false);}
    }
  }
  const readFirstPage=useEffectEvent(()=>{if(!page&&!notice&&!unsupported&&privateView!=='hidden')void list();});
  useEffect(()=>{
    if(pendingKey&&checkedMarker===pendingKey&&!resetOnIdle.current)readFirstPage();
  },[checkedMarker,pendingKey,section,applied,unsupported]);

  async function compare(key:PrivateTextSection,revision:number,reconcile=false,savedAt?:string,activity?:FeedRow){
    if(!siteId||closed||active.current||
      (reconcile?pending?.section!==key||pending?.source_revision!==revision:!!pending))return;
    const client=createPrivateTextHistoryClient(scope,siteId,key);
    setActivityRow(activity);
    const q=begin();setBusy(true);setNotice('loading');setView(undefined);setRowSavedAt(savedAt);setEventBefore(undefined);setConfirmation(false);setShowComparison(reconcile);
    try{
      const data=await client.compare(revision,q.signal);
      let prior:View['historical']|undefined;
      if(timeline&&!reconcile&&revision>1){
        try{prior=(await client.detail(revision-1,q.signal)).content;}catch{/* No verified predecessor: show related revision instead. */}
      }
      if(!q.signal.aborted){setEventBefore(prior);setView(data);setNotice(reconcile?'unknown':undefined);}
    }
    catch{if(!q.signal.aborted)setNotice('read-error');}
    finally{if(active.current===q)active.current=null;if(!q.signal.aborted)setBusy(false);}
  }
  function keepCurrentDraft(){
    if(closed||active.current||!pending||view?.raw.section!==pending.section||view?.raw.revision!==pending.source_revision)return;
    // A read-back plus an explicit choice abandons recovery; it does not prove
    // whether the original write committed, and it performs no write itself.
    try{sessionStorage.removeItem(pendingKey);}catch{setNotice('unknown');return;}
    setPending(undefined);setView(undefined);setPage(undefined);setNotice('kept');
    resetRestoredWorkspaceBaselines(scope);
  }
  async function restore(retry=false){
    const key=retry?pending?.section:view?.raw.section;
    if(!siteId||!key||closed||active.current)return;
    if(!retry&&!confirmation||retry&&!pending||!retry&&!view)return;
    const client=createPrivateTextHistoryClient(scope,siteId,key);
    let command:PrivateTextRestoreCommand;
    // Never overwrite a browser-local edit or an outstanding original save.
    try{
      if(readWorkspaceSnapshot(scope)?.dirtyModules.includes(key)||readPendingText(localStorage,scope,key)){
        setNotice('blocked');return;
      }
      command=retry?pending!:client.prepareRestore(view!.raw);
      sessionStorage.setItem(pendingKey,JSON.stringify(command));
    }catch{setNotice('blocked');return;}
    setRelated(undefined);jumpFocus.current=false;
    setBusy(true);setPending(command);setView(undefined);setConfirmation(false);setNotice('loading');
    const q=begin();
    const forget=()=>{
      try{sessionStorage.removeItem(pendingKey);}catch{/* Same UUID remains safe to reconcile. */}
      setPending(undefined);
    };
    try{
      const result=await client.restore(command,q.signal);
      if(q.signal.aborted)return;
      forget();setView(undefined);setPage(undefined);setNotice(result.state);
      if(result.state==='restored')resetRestoredWorkspaceBaselines(scope);
    }catch{
      if(q.signal.aborted)return;
      // V41's 409 can mean a stale draft or a mismatched existing receipt.
      // Neither the shared status code nor a failed retry proves non-commit.
      setNotice('unknown');
    }finally{if(active.current===q)active.current=null;if(!q.signal.aborted)setBusy(false);}
  }
  const status:Record<Notice,[string,string]>={
    loading:['正在核对…','Checking…'], 'read-error':['暂时无法读取，请重试。','Could not read history. Try again.'],
    blocked:['请先保留或核对当前编辑，再恢复。','Save or reconcile your current edits before restoring.'],
    unknown:['恢复结果未确认。可复核原请求，或只读比对当前草稿，不要重新发起。','Restore outcome is unknown. Check the original request or compare the current draft without writing.'],
    kept:['已结束核对，未发起新的恢复。','Review ended. No new restore was submitted.'],
    restored:['已复制到新的私人草稿版本，未发布。','Restored as a new private draft revision. Nothing was published.'],
    unchanged:['内容与当前私人草稿相同，未生成新版本。','The current private draft already matches. No version was added.']
  };
  const language=locale==='zh'?'zh-CN':'en';
  const dateTime=new Intl.DateTimeFormat(language,{dateStyle:'medium',timeStyle:'short',timeZone:BEIJING_TIME_ZONE});
  const dateOnly=new Intl.DateTimeFormat(language,{dateStyle:'long',timeZone:BEIJING_TIME_ZONE});
  const clockTime=new Intl.DateTimeFormat(language,{timeStyle:'short',timeZone:BEIJING_TIME_ZONE});
  const closeDetail=()=>{setView(undefined);setConfirmation(false);};
  const sectionLabel=(key:PrivateTextSection)=>oldSectionLabel(key,locale);
  const activityTitle=(row:FeedRow)=>row.action==='restore'
    ?t('恢复了'+sectionLabel(row.section),'Restored '+sectionLabel(row.section))
    :row.action==='save'?t('保存了'+sectionLabel(row.section),'Saved '+sectionLabel(row.section))
      :t(sectionLabel(row.section)+'的历史版本',sectionLabel(row.section)+' historical revision');
  const activityNote=(row:FeedRow)=>row.action==='restore'
    ?t('从版本 '+row.sourceRevision+' 恢复为版本 '+row.revision,'Restored revision '+row.sourceRevision+' as revision '+row.revision)
    :row.action==='save'?saveName(row.revision)
      :t('版本 '+row.revision+' · 未记录操作类型','Revision '+row.revision+' · action not recorded');
  const saveName=(revision:number)=>t('第 '+revision+' 次保存','Save '+revision);
  const versionName=(key:PrivateTextSection,revision:number)=>sectionLabel(key)+' · '+saveName(revision);
  const conflict=filters.date==='custom'&&!!filters.from&&!!filters.through&&filters.from>filters.through;
  function matchesFilters(row:FeedRow){
    const day=beijingDay(row.savedAt);
    const searchable=[timeline?activityTitle(row):'',timeline?activityNote(row):'',oldSectionLabel(row.section,'zh'),oldSectionLabel(row.section,'en'),t('版本 ','Revision ')+row.revision,saveName(row.revision),String(row.revision),day,dateOnly.format(new Date(row.savedAt))].join(' ').toLocaleLowerCase();
    const rowAction=row.action;
    return (!timeline||applied.action==='all'||applied.action===rowAction)&&(!applied.from||day>=applied.from)&&(!applied.through||day<=applied.through)&&searchable.includes(applied.search);
  }
  const rows=page?.items??[];
  const filtering=Boolean(applied.search||applied.from||applied.through||applied.action!=='all');
  function stageSection(next:FeedSection){
    setRelated(undefined);jumpFocus.current=false;
    setSection(next);setPage(undefined);setCursors([]);setView(undefined);setNotice(undefined);setConfirmation(false);
  }
  const visibleRelated=!timeline&&privateView==='versions'&&!cursors.length?related:undefined;
  const isRelated=(row:FeedRow)=>!!visibleRelated&&row.section===visibleRelated.section&&row.revision===visibleRelated.revision;
  function versionRow(row:FeedRow,index:number,linked=false){
    return <li key={row.section+':'+row.revision}>
        {timeline&&(index===0||beijingDay(row.savedAt)!==beijingDay(rows[index-1].savedAt))&&
          <h3 className="history-day">{dateOnly.format(new Date(row.savedAt))}</h3>}
        <button className="history-row" type="button" ref={linked?relatedButton:undefined} data-related={linked?'':undefined} disabled={busy||!!pending} onClick={event=>{event.currentTarget.focus();void compare(row.section,row.revision,false,row.savedAt,row);}}>
          <span className="history-row-icon"><ActionIcon action={timeline&&(row.action==='save'||row.action==='restore')?row.action:undefined}/></span>
          <span className="history-row-copy">{timeline?<><strong>{activityTitle(row)}</strong>
            <span className="history-note">{activityNote(row)}</span></>:
            <><strong>{versionName(row.section,row.revision)}</strong>
              {linked&&<span className="history-note">{t('来自修改记录','Linked from change log')}</span>}</>}</span>
          <time dateTime={row.savedAt} title={dateTime.format(new Date(row.savedAt))+' '+beijingZoneLabel(locale)}>{timeline?clockTime.format(new Date(row.savedAt)):dateTime.format(new Date(row.savedAt))+' '+beijingZoneLabel(locale)}</time>
          <span className="history-row-cta">{timeline?t('详情','Details'):t('查看版本','View version')}</span>
        </button>
      </li>;
  }
  return <>
    {closed||!siteId?<p role="status">{t('当前没有已核实的私人工作区。','No verified private workspace is available.')}</p>:<>
      <p className="history-note">{t('显示本账户的栏目保存版本。可按日期和记录标题查找；旧版本如未记录操作类型，仅在「全部操作」中显示。不包含发布或文件操作。','Search section versions by date or title. Older revisions without a recorded action appear under All actions only. Publishing and file activity are not included.')}</p>
      <form className="history-filters history-private-filters" onSubmit={event=>{
        event.preventDefault();if(conflict||busy||pending)return;
        setApplied({action:filters.action,search:filters.search.trim().toLocaleLowerCase(),...historyDateRange(filters.date,{from:filters.from,through:filters.through})});
        setAppliedSection(selectedSection);
        stageSection(selectedSection==='files'?'all':selectedSection);
      }}>
        <label className="history-search">{t('搜索','Search')}
          <span><svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6">
            <circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/>
          </svg><input type="search" maxLength={80} placeholder={t('搜索历史记录','Search history')}
            value={filters.search} disabled={busy||!!pending} onChange={event=>setFilters({...filters,search:event.target.value})}/></span>
        </label>
        <FilterMenu title={t('栏目','Section')} value={selectedSection} disabled={busy||!!pending}
          onChange={value=>setSelectedSection(value as OldSection)}
          options={[[ 'all',t('全部栏目','All sections')],...oldSections.map(key=>[key,oldSectionLabel(key,locale)] as const)]}/>
        {timeline&&<FilterMenu title={t('操作','Action')} value={filters.action} disabled={busy||!!pending}
          onChange={action=>setFilters({...filters,action:action as typeof filters.action})}
          options={[[ 'all',t('全部操作','All actions')],...oldActions.map(key=>[key,oldActionLabel(key,locale)] as const)]}/>}
        <FilterMenu title={t('日期 (北京时间)','Date (Beijing time)')} value={filters.date} disabled={busy||!!pending}
          onChange={date=>setFilters({...filters,date:date as DateFilter})}
          options={[[ 'all',t('全部日期','All dates')],['week',t('最近 7 天','Last 7 days')],
            ['month',t('最近 30 天','Last 30 days')],['custom',t('自定义日期','Custom range')]]}/>
        {filters.date==='custom'&&(['from','through'] as const).map(key=><label className="history-date" key={key}>
          {key==='from'?t('起始日期 (北京时间)','From (Beijing time)'):t('结束日期 (北京时间)','Through (Beijing time)')}
          <input type="date" value={filters[key]} disabled={busy||!!pending} onChange={event=>setFilters({...filters,[key]:event.target.value})}/>
        </label>)}
        <div className="history-filter-actions">
          <button className="dashboard-action dashboard-action-primary" type="submit" disabled={busy||!!pending||conflict}>{t('应用筛选','Apply filters')}</button>
          <button className="dashboard-action history-filter-reset" type="button" disabled={busy||!!pending} onClick={()=>{
            setFilters(emptyFilter);setApplied({action:'all',search:'',from:'',through:''});setSelectedSection('all');setAppliedSection('all');stageSection('all');
          }}>{t('重置','Reset')}</button>
        </div>
      </form>
      {conflict&&<p role="alert">{t('结束日期必须晚于或等于起始日期。','Choose an end date on or after the start date.')}</p>}
      {!timeline&&<section className="history-version-group" aria-label={t('重要版本','Important versions')}>
        <div className="history-version-heading"><h2>{t('重要版本','Important versions')}</h2></div>
        <p className="history-note">{t('整站版本尚未开放。','Whole-site versions are not available yet.')}</p>
      </section>}
      <section className="history-version-group" aria-label={timeline?t('栏目保存记录','Section changes'):t('栏目保存历史','Section save history')}>
      {!timeline&&<h2>{t('栏目保存历史','Section save history')}</h2>}
      {unsupported&&<p className="history-status" role="status">{t('当前普通账号的历史接口尚不提供此类记录。','This type of history is not available through the current account interface.')}</p>}
      {visibleRelated&&!rows.some(isRelated)&&!unsupported&&
        <ol className="history-list history-versions" aria-label={t('关联版本','Related version')}>
          {versionRow(visibleRelated,0,true)}
        </ol>}
      {!unsupported&&!!rows.length&&<ol className={timeline?'history-list history-timeline':'history-list history-versions'}>
        {rows.map((row,index)=>versionRow(row,index,isRelated(row)))}
      </ol>}
      {!unsupported&&page&&!rows.length&&<p className="history-status" role="status">{filtering&&page.next?
        t('已查范围暂无匹配。点「下一页」继续查找更早记录。','No matches in the range checked. Select Next page to search older records.'):
        timeline?t('暂无符合条件的修改。','No matching changes.'):
        t('暂无符合条件的保存版本。','No matching saved versions.')}</p>}
      </section>
      {(notice==='restored'||notice==='unchanged'||notice==='kept'||notice==='read-error')&&
        <button type="button" className="dashboard-action history-private-refresh" disabled={busy||!!pending}
          onClick={()=>void list()}>{t('刷新版本','Refresh revisions')}</button>}
      {pending&&<div className="history-filter-actions">
        <button className="dashboard-action" type="button" disabled={busy||dirty} onClick={()=>void restore(true)}>
          {t('复核原恢复请求','Check original restore request')}
        </button>
        <button className="dashboard-action" type="button" disabled={busy} onClick={()=>{
          if(pending.source_revision!==null)void compare(pending.section,pending.source_revision,true);
        }}>
          {t('只读比对当前草稿','Compare current draft without writing')}
        </button>
      </div>}
      {notice&&<p role="status">{status[notice][locale==='zh'?0:1]}</p>}
      {!unsupported&&(page||cursors.length>0)&&
        <nav className="history-pagination history-private-pagination" aria-label={t('历史记录分页','History pagination')}>
          <button className="dashboard-action history-page-prev" type="button" disabled={busy||!!pending||!cursors.length}
            onClick={()=>void list(cursors.slice(0,-1))}>{t('上一页','Previous page')}</button>
          <span role="status" className="history-page-index">{t('第 '+(cursors.length+1)+' 页','Page '+(cursors.length+1))}</span>
          <button className="dashboard-action history-page-next" type="button" disabled={busy||!!pending||!page?.next}
            onClick={()=>{if(page?.next)void list([...cursors,page.next]);}}>{t('下一页','Next page')}</button>
        </nav>}
      {view&&<HistoryDialog title={timeline&&!pending&&activityRow?activityTitle(activityRow):
        confirmation&&!pending?t('确认恢复为私人草稿','Confirm restore to private draft'):versionName(view.raw.section,view.raw.revision)}
        close={closeDetail} view={confirmation?'restore':showComparison?'compare':'detail'}>
        {timeline&&!pending?<HistoryActivityLayout time={rowSavedAt?dateTime.format(new Date(rowSavedAt))+' '+beijingZoneLabel(locale):undefined}
            result={t('已提交','Committed')}
            action={openPrivateVersions&&rowSavedAt&&<button className="dashboard-action dashboard-action-secondary" type="button" disabled={busy}
              onClick={()=>{
                if(closed||pending||active.current)return;
                setRelated({section:view.raw.section,revision:view.raw.revision,savedAt:rowSavedAt});
                jumpFocus.current=true;
                setPage(undefined);setCursors([]);setNotice(undefined);
                closeDetail();openPrivateVersions();
              }}>{t('前往相关版本','Go to related version')}</button>}>
          {eventBefore?<><h3>{t('本次变化','Changes in this activity')}</h3>
            <Comparison activity before={eventBefore} after={view.historical}
              sources={[versionName(view.raw.section,view.raw.revision-1),versionName(view.raw.section,view.raw.revision)]}/>
          </>:<><h3>{t('相关修订','Related revision')}</h3>
            <p className="history-note">{t('无法确认前一修订，以下是该版本的内容。','The prior revision is not verified; this is the saved version.')}</p>
            <ContentView content={view.historical}/>
          </>}
          </HistoryActivityLayout>:confirmation&&!pending?<HistoryRestoreLayout
          subject={versionName(view.raw.section,view.raw.revision)+(rowSavedAt?' · '+dateTime.format(new Date(rowSavedAt))+' '+beijingZoneLabel(locale):'')}
          notice={dirty?t('当前有未保存修改。请先保存或处理这些修改。','Save or resolve your unsaved edits before restoring.'):
            t('只恢复此栏目的私人草稿，并保留已有历史。不会发布。','Restore this private draft section only. Its history stays intact and nothing is published.')}
          impactLabel={t('查看恢复影响','View restore impact')}
          impact={<Comparison before={view.current} after={view.historical} sources={[
            t('当前私人草稿','Current private draft'),versionName(view.raw.section,view.raw.revision)
          ]}/>}
          busy={busy} blocked={dirty} cancel={()=>setConfirmation(false)} confirm={()=>void restore()}
          confirmLabel={t('确认恢复','Confirm restore')}
          feedback={notice==='blocked'&&<p role="status">{status.blocked[locale==='zh'?0:1]}</p>}/>:<>
          {!pending?<HistoryVersionToolbar
            meta={rowSavedAt&&<time dateTime={rowSavedAt}>{dateTime.format(new Date(rowSavedAt))} {beijingZoneLabel(locale)}</time>}
            compare={showComparison} onContent={()=>setShowComparison(false)} onCompare={()=>setShowComparison(true)}
            restore={view.raw.revision<view.raw.currentRevision&&
              <button className="dashboard-action" type="button" disabled={busy||dirty}
                onClick={()=>setConfirmation(true)}>{t('恢复为私人草稿…','Restore to private draft…')}</button>}/>:<>
            {view.raw.section===pending.section&&view.raw.revision===pending.source_revision&&
              <div className="history-version-actions"><button className="dashboard-action" type="button" disabled={busy} onClick={keepCurrentDraft}>
                {t('结束核对，保留当前草稿','End review and keep current draft')}
              </button></div>}
          </>}
          {showComparison&&!pending&&siteId?<PrivateRevisionComparison key={view.raw.section+':'+view.raw.revision}
            scope={scope} siteId={siteId} view={view} savedAt={rowSavedAt}/>:showComparison?<Comparison before={view.current} after={view.historical} sources={[
            t('当前私人草稿 ','Current private draft ')+view.raw.currentRevision,t('所选版本 ','Selected revision ')+view.raw.revision
          ]}/>:<ContentView content={view.historical}/>}
        </>}
      </HistoryDialog>}
    </>}
  </>;
}

// The picker performs only reads. The parent's verified view remains the
// restore source, regardless of what version is chosen for comparison.
function PrivateRevisionComparison({scope,siteId,view,savedAt}:{scope:string;siteId:string;view:View;savedAt?:string}){
  const {locale}=useUiLocale();
  const t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const {section,revision,currentRevision}=view.raw;
  const [cursors,setCursors]=useState<number[]>([]);
  const before=cursors.at(-1)??null;
  const [page,setPage]=useState<{before:number|null;data:PrivateTextPage}>();
  const [pageError,setPageError]=useState(false);
  const [selected,setSelected]=useState<number|'current'>();
  const [selectedAt,setSelectedAt]=useState<string>();
  const [other,setOther]=useState<{revision:number;content:View['historical']}>();
  const [detailError,setDetailError]=useState(false);
  const [listAttempt,retryList]=useState(0);
  const [detailAttempt,retryDetail]=useState(0);
  useEffect(()=>{
    const q=new AbortController();
    const client=createPrivateTextHistoryClient(scope,siteId,section);
    void client.list(before,q.signal).then(data=>{
      if(!q.signal.aborted)setPage({before,data});
    }).catch(()=>{if(!q.signal.aborted)setPageError(true);});
    return ()=>q.abort();
  },[scope,siteId,section,before,listAttempt]);
  useEffect(()=>{
    if(typeof selected!=='number')return;
    const q=new AbortController();
    const client=createPrivateTextHistoryClient(scope,siteId,section);
    void client.detail(selected,q.signal).then(data=>{
      if(!q.signal.aborted)setOther({revision:data.raw.revision,content:data.content});
    }).catch(()=>{if(!q.signal.aborted)setDetailError(true);});
    return ()=>q.abort();
  },[scope,siteId,section,selected,detailAttempt]);
  const ready=page?.before===before?page.data:undefined;
  const choices=(ready?.items??[]).filter(row=>row.revision!==revision).map(row=>row.revision);
  if(typeof selected==='number'&&!choices.includes(selected))choices.push(selected);
  const name=(r:number)=>oldSectionLabel(section,locale)+' · '+t('第 '+r+' 次保存','Save '+r);
  const date=new Intl.DateTimeFormat(locale==='zh'?'zh-CN':'en',{dateStyle:'medium',timeStyle:'short',timeZone:BEIJING_TIME_ZONE});
  const readyOther=selected!==undefined&&other?.revision===selected?other.content:undefined;
  const currentLabel=t('当前私人草稿 ','Current private draft ')+currentRevision;
  const describe=(r:number,at?:string)=>name(r)+(at?' · '+date.format(new Date(at))+' '+beijingZoneLabel(locale):'');
  const baseLabel=describe(revision,savedAt);
  const otherFirst=typeof selected==='number'&&selected<revision;
  return <>
    <div className="history-version-actions">
    <FilterMenu title={t('比较对象','Compare with')} value={selected===undefined?'':String(selected)}
      onChange={value=>{
        const next=value===''?undefined:value==='current'?'current':Number(value);
        if(typeof next==='number'&&!choices.includes(next))return;
        if(next!==selected){
          setSelectedAt(ready?.items.find(row=>row.revision===next)?.savedAt);
          setOther(undefined);setDetailError(false);setSelected(next);
        }
      }} options={[
        ['',t('选择比较对象','Choose a version')],
        ['current',t('当前私人草稿','Current private draft')],
        ...choices.map(r=>{
          const at=ready?.items.find(row=>row.revision===r)?.savedAt??(r===selected?selectedAt:undefined);
          return [String(r),describe(r,at)] as const;
        })
      ]}/>
    {(cursors.length>0||ready?.next!=null||!ready)&&<div className="history-pagination">
      {cursors.length>0&&<button className="dashboard-action" type="button" onClick={()=>{
        setPageError(false);setCursors(cursors.slice(0,-1));
      }}>{t('上一组版本','Previous choices')}</button>}
      {ready?.next!=null&&<button className="dashboard-action" type="button" onClick={()=>{
        if(ready.next!==null){setPageError(false);setCursors([...cursors,ready.next]);}
      }}>{t('更多较早版本','Older versions')}</button>}
      {!ready&&<p className="history-note" role="status">{pageError?
        t('无法读取比较对象。','Comparison choices could not be loaded.'):t('正在读取比较对象…','Loading comparison choices…')}</p>}
      {pageError&&<button className="dashboard-action" type="button" onClick={()=>{
        setPageError(false);retryList(value=>value+1);
      }}>{t('重试列表','Retry list')}</button>}
    </div>}
    </div>
    {selected==='current'?<Comparison before={view.historical} after={view.current} sources={[baseLabel,currentLabel]}/>:
      typeof selected==='number'&& (readyOther?<Comparison
        before={otherFirst?readyOther:view.historical} after={otherFirst?view.historical:readyOther}
        sources={otherFirst?[describe(selected,selectedAt),baseLabel]:[baseLabel,describe(selected,selectedAt)]}/>:<>
        <p role="status">{detailError?t('比较版本无法读取。','The comparison version could not be read.'):
          t('正在读取比较版本…','Loading the comparison version…')}</p>
        {detailError&&<button className="dashboard-action" type="button" onClick={()=>{
          setDetailError(false);retryDetail(value=>value+1);
        }}>{t('重试比较','Retry comparison')}</button>}
      </>)}
  </>;
}
