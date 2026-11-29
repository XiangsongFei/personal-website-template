'use client';

import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {useUiLocale} from './ui-locale';
import {watchAccountSession} from '../../lib/account/session-change';
import {readWorkspaceSnapshot} from './workspace-draft';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto';
import {actions,compareHistory,historyPath,sections,type Activity,type Content,type HistoryPage,type Version,type VersionDetail} from '../../lib/history/model';
import {exampleActivities,exampleDetails,exampleVersionName,exampleActivityBefore} from '../../lib/history/examples';
import {activityRevisionId,historicalOrder,historyDateRange,utcDay,type DateFilter} from '../../lib/history/reading';
import {MediaMenu} from './media-menu';
import './history-workspace.css';

type Locale='zh'|'en';
type Source='example'|'account'|'unopened';
type Tab='activity'|'versions';
type Filters={search:string;section:string;action:string;from:string;through:string};
type State<T>={key:string;result:T}|{key:string;error:'loading'|'denied'|'unavailable'|'failed'|'unopened'};
const emptyFilters:Filters={search:'',section:'',action:'',from:'',through:''};
const sectionLabels:Record<string,[string,string]>={
  profile:['个人资料','Profile'],introduction:['个人介绍','Introduction'],education:['教育经历','Education'],
  experience:['工作经历','Experience'],projects:['项目经历','Projects'],skills:['技能','Skills'],awards:['荣誉奖项','Awards'],
  contact:['联系信息','Contact'],links:['链接','Links'],'site-text':['网站文字','Website text'],files:['文件','Files'],
};
const actionLabels:Record<string,[string,string]>={
  save:['保存','Saved'],upload:['上传文件','Uploaded file'],assign:['更新文件引用','Updated file reference'],
  remove:['移除文件引用','Removed file reference'],'create-version':['创建版本','Created version'],
  restore:['恢复为草稿','Restored to draft'],publish:['发布网站','Published'],unpublish:['撤回发布','Unpublished'],
};
const labels:Record<string,[string,string]>={
  ...sectionLabels,...actionLabels,title:['标题','Title'],description:['说明','Description'],name:['名称','Name'],
  text:['正文','Text'],method:['方法','Method'],organization:['机构','Organization'],program:['专业','Program'],
  period:['期间','Period'],items:['技能项','Skills'],year:['年份','Year'],category:['类别','Category'],
  detail:['详情','Details'],focus:['求职方向','Focus'],status:['求职状态','Availability'],statusType:['状态类型','Status'],
  records:['记录','Entries'],avatar:['头像','Portrait'],'pdf-zh':['中文 PDF','Chinese PDF'],'pdf-en':['英文 PDF','English PDF'],
  added:['新增','Added'],changed:['修改','Changed'],removed:['删除','Removed'],moved:['排序变化','Reordered'],file:['文件引用变更','File reference changed'],
  revision:['栏目修订','Section revision'],named:['重要版本','Named version'],published:['发布快照','Publication snapshot'],
};
const label=(key:string,locale:Locale)=>{
  const entry=labels[key]??(key.startsWith('project:')?['项目图片','Project image']:
    key.startsWith('methods:')?['项目方法','Project methods']:undefined);
  return entry?.[locale==='zh'?0:1]??key.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/(^|[-_])\w/g,text=>text.replace(/[-_]/,' ').toUpperCase());
};
const dateTime=(at:string,locale:Locale)=>new Intl.DateTimeFormat(locale==='zh'?'zh-CN':'en',{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'}).format(new Date(at));
const clockTime=(at:string,locale:Locale)=>new Intl.DateTimeFormat(locale==='zh'?'zh-CN':'en',{timeStyle:'short',timeZone:'UTC'}).format(new Date(at));
const dayLabel=(at:string,locale:Locale)=>new Intl.DateTimeFormat(locale==='zh'?'zh-CN':'en',{dateStyle:'long',timeZone:'UTC'}).format(new Date(at));
const versionName=(version:Version,locale:Locale)=>exampleVersionName(version.id,locale)??version.name??
  (locale==='zh'?label(version.section,locale)+' · 修订 '+version.number:label(version.section,locale)+' · Revision '+version.number);
const slotLabel=(slot:string,locale:Locale)=>labels[slot]||slot.startsWith('project:')?label(slot,locale):label('files',locale);
const pageSize=6;

function useHistoryRequest<T>(scope:string,path:string|null,epoch:number){
  const key=scope+'|'+epoch+'|'+path;
  const [state,setState]=useState<State<T>>({key,error:'loading'});
  useEffect(()=>{
    if(!path)return;
    const controller=new AbortController();
    const stop=watchAccountSession(()=>controller.abort(),true);
    const settle=(next:State<T>)=>setState(current=>current.key===key?next:current);
    void (async()=>{
      try{
        const response=await fetch(historyPath+path,{cache:'no-store',credentials:'same-origin',redirect:'error',
          signal:controller.signal,headers:{[workspaceScopeHeader]:scope}});
        if(controller.signal.aborted)return;
        if(!response.ok){
          const error=response.status===401||response.status===403||response.status===409?'denied':
            response.status===404?'unopened':response.status===503?'unavailable':'failed';
          settle({key,error});
          return;
        }
        if(response.headers.get(workspaceScopeHeader)!==scope){settle({key,error:'denied'});return;}
        const result=await response.json() as T;
        if(!controller.signal.aborted)settle({key,result});
      }catch{
        if(!controller.signal.aborted)settle({key,error:'failed'});
      }
    })();
    return ()=>{controller.abort();stop();};
  },[key,path,scope]);
  if(state.key!==key){
    setState({key,error:'loading'});
    return undefined;
  }
  return state;
}

function HistoryDialog({title,children,close,view}:{title:string;children:ReactNode;close:()=>void;view:string}){
  const {locale}=useUiLocale(),dialog=useRef<HTMLDialogElement>(null),closeButton=useRef<HTMLButtonElement>(null);
  const body=useRef<HTMLDivElement>(null);
  const heading=useId();
  useEffect(()=>{
    const element=dialog.current;
    const previous=document.activeElement;
    element?.showModal();
    closeButton.current?.focus();
    return ()=>{
      element?.close();
      if(previous instanceof HTMLElement&&previous.isConnected)previous.focus({preventScroll:true});
    };
  },[]);
  useEffect(()=>{
    body.current?.scrollTo(0,0);
    closeButton.current?.focus({preventScroll:true});
  },[view]);
  return <dialog ref={dialog} className="history-dialog" aria-labelledby={heading} onCancel={event=>{event.preventDefault();close();}}
    onKeyDown={event=>{
      if(event.key==='Escape'){
        const dashboard=event.currentTarget.closest<HTMLElement>('.dashboard');
        if(dashboard)dashboard.dataset.inputModality='keyboard';
      }
    }}>
    <header><h2 id={heading}>{title}</h2><button className="dashboard-action" ref={closeButton} onClick={close}>{locale==='zh'?'关闭':'Close'}</button></header>
    <div className="history-dialog-body" ref={body}>{children}</div>
  </dialog>;
}

function LongValue({value}:{value?:string}){
  const {locale}=useUiLocale();
  if(!value)return <span>—</span>;
  if(value.length<=180&&value.split('\n').length<=4)return <span className="history-long">{value}</span>;
  return <details className="history-disclosure"><summary>
    <span className="history-value-preview">{value.slice(0,150)}…</span>
    <span>{locale==='zh'?'展开或收起全文':'Toggle full text'}</span>
  </summary><p className="history-long">{value}</p></details>;
}

function Fields({items}:{items:Content['fields']}){
  const {locale}=useUiLocale();
  const neutral=items.filter(field=>!field.locale);
  const columns=(['zh','en'] as const).map(language=>({language,fields:items.filter(field=>field.locale===language)}));
  const fields=(values:Content['fields'])=><dl className="history-fields">{values.map(field=><div key={field.key}>
    <dt>{label(field.key,locale)}</dt><dd><LongValue value={field.value}/></dd>
  </div>)}</dl>;
  return <>
    {!!neutral.length&&fields(neutral)}
    {columns.some(column=>column.fields.length>0)&&<div className="history-language-columns">
      {columns.filter(column=>column.fields.length>0).map(({language,fields:values})=><section key={language}>
        <h4 lang={language}>{language==='zh'?'中文':'English'}</h4>{fields(values)}
      </section>)}
    </div>}
  </>;
}

function ContentView({content}:{content:Content}){
  const {locale}=useUiLocale();
  const t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const methods=new Map(content.groups.filter(group=>group.key.startsWith('methods:')).map(group=>[group.key,group.items]));
  const groups=content.groups.filter(group=>!group.key.startsWith('methods:')&&group.items.length);
  return <div className="history-content">
    {!content.fields.length&&!groups.length&&!content.files.length&&<p>{t('此修订没有可显示的内容。','This revision has no content to display.')}</p>}
    <Fields items={content.fields}/>
    {groups.map(group=><section key={group.key}><h3>{label(group.key,locale)}</h3>
      <ol className="history-records">{group.items.map((item,index)=>{
        const headings=item.fields.filter(field=>['title','name','organization','program'].includes(field.key)&&field.value.trim());
        const recordName=headings.find(field=>field.locale===locale)?.value??headings[0]?.value;
        const recordMethods=(['zh','en'] as const).flatMap(language=>methods.get('methods:'+item.id+':'+language)??[]);
        return <li key={item.id}><h3>{recordName??t('记录 '+(index+1),'Entry '+(index+1))}</h3>
          <Fields items={item.fields}/>
          {!!recordMethods.length&&<details className="history-methods"><summary>{t('项目方法','Project methods')}</summary>
            <ol>{recordMethods.map(method=><li key={method.id}><Fields items={method.fields}/></li>)}</ol>
          </details>}
        </li>;
      })}</ol>
    </section>)}
    {!!content.files.length&&<section><h3>{t('文件引用','File references')}</h3><ul className="history-file-list">
      {content.files.map(file=><li key={file.slot}><strong>{slotLabel(file.slot,locale)}</strong><span>{file.name}</span>
        <span className="history-note">{t('文件版本','File version')} <code>{file.version}</code></span></li>)}
    </ul><p className="history-note">{t('此处仅显示历史引用。','Historical references only.')}</p></section>}
  </div>;
}

function ActionIcon({action}:{action?:Activity['action']}){
  const paths=action==='remove'?'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13':
    action==='assign'||action==='upload'?'m9 15 6-6M8 16l-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2 10a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-1 1':
    action==='save'?'M6 5h9l3 3v12H6zM9 5v5h6V5m-6 15v-6h6v6':'M5 4h11l3 3v13H5zM8 11h8m-8 4h8';
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5"
    strokeLinecap="round" strokeLinejoin="round"><path d={paths}/></svg>;
}

function activityTitle(item:Activity,locale:Locale){
  const section=label(item.section,locale),target=item.slot?slotLabel(item.slot,locale):label('files',locale);
  const text:Record<Activity['action'],[string,string]>={
    save:['保存了'+section,'Saved '+section],upload:['上传了文件','Uploaded a file'],
    assign:['更新了'+target+'引用','Updated '+target+' reference'],remove:['移除了'+target+'引用','Removed '+target+' reference'],
    'create-version':['创建了版本','Created a version'],restore:['恢复了草稿','Restored the draft'],
    publish:['发布了网站','Published the site'],unpublish:['撤回了网站发布','Unpublished the site'],
  };
  return text[item.action][locale==='zh'?0:1];
}

function FilterMenu({title,value,onChange,options}:{title:string;value:string;onChange:(value:string)=>void;options:readonly (readonly [string,string])[]}){
  return <div className="history-filter-menu">
    <span>{title}</span>
    <MediaMenu label={options.find(([key])=>key===value)?.[1]??title} accessibleLabel={title}>
      {options.map(([key,text])=><button type="button" className="media-button" key={key}
        aria-pressed={key===value} onClick={()=>onChange(key)}>{text}</button>)}
    </MediaMenu>
  </div>;
}

function ComparePicker({scope,detail,example,options,comparison,onCompare,epoch}:{
  scope:string;detail:VersionDetail;example:boolean;options:Version[];comparison:string;onCompare:(value:string)=>void;epoch:number;
}){
  const {locale}=useUiLocale();
  const t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const [page,setPage]=useState<string|null>(null);
  const [selected,setSelected]=useState<Version>();
  const query=new URLSearchParams({section:detail.version.section});
  if(page)query.set('cursor',page);
  const state=useHistoryRequest<HistoryPage<Version>>(scope,example?null:'/versions?'+query,epoch);
  const result=state&&'result' in state?state.result:undefined;
  const values=(example?options:result?.items??[]).filter(version=>version.id!==detail.version.id&&version.section===detail.version.section);
  if(selected&&selected.id===comparison&&!values.some(version=>version.id===selected.id))values.push(selected);
  return <>
    <label>{t('比较对象','Compare with')}<select value={comparison} onChange={event=>{
      const id=event.target.value;
      setSelected(values.find(version=>version.id===id));
      onCompare(id);
    }}>
      <option value="">{t('选择比较对象','Choose a source')}</option>
      {detail.current&&<option value="current">{example?t('当前示例内容','Current sample'):t('当前已保存栏目','Current saved section')}</option>}
      {values.map(version=><option key={version.id} value={version.id}>{versionName(version,locale)}</option>)}
    </select></label>
    {!example&&<div className="history-pagination">
      {page&&<button className="dashboard-action" onClick={()=>setPage(null)}>{t('最初候选','First choices')}</button>}
      {result?.next&&<button className="dashboard-action" onClick={()=>setPage(result.next)}>{t('更多较早版本','Older versions')}</button>}
      {state&&'error' in state&&<span className="history-note" role="status">{state.error==='loading'?
        t('正在读取比较对象…','Loading comparison choices…'):
        t('无法读取更多比较对象。','More comparisons could not be loaded.')}</span>}
    </div>}
  </>;
}

function Comparison({before,after,sources}:{before:Content;after:Content;sources:readonly [string,string]}){
  const {locale}=useUiLocale();
  const t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const sides=[t('来源 A','Source A'),t('来源 B','Source B')];
  const changes=compareHistory(before,after);
  return <div className="history-comparison">
    <div className="history-comparison-sources">{sources.map((source,index)=><p key={index}><span>{sides[index]}</span><strong>{source}</strong></p>)}</div>
    {!changes.length?<p>{t('这两个来源没有差异。','There are no changes between these sources.')}</p>:<ol className="history-list history-changes">
    {changes.map((change,index)=>{
      const rowTitle=change.entryTitle?.find(field=>field.locale===locale)?.value??change.entryTitle?.[0]?.value;
      return <li key={index}><div>
      <strong>{label(change.kind,locale)}{change.field?' · '+label(change.field,locale):''}</strong>
      {change.locale&&<span lang={change.locale}>{change.locale.toUpperCase()}</span>}
      {change.group&&<span>{label(change.group,locale)}{rowTitle?' · '+rowTitle.slice(0,120):''}</span>}
    </div>
    <div className="history-difference">
      <section aria-label={sources[0]}><span className="history-side-marker" aria-hidden="true">{sides[0]}</span><LongValue value={change.before}/></section>
      <section aria-label={sources[1]}><span className="history-side-marker" aria-hidden="true">{sides[1]}</span><LongValue value={change.after}/></section>
    </div></li>;})}
  </ol>}</div>;
}

export function HistoryWorkspace({source,scope}:{source:Source;scope:string}){
  const {locale}=useUiLocale();
  const t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const [tab,setTab]=useState<Tab>('activity');
  const [filters,setFilters]=useState(emptyFilters), [applied,setApplied]=useState(emptyFilters);
  const [dateFilter,setDateFilter]=useState<DateFilter>('all');
  const [versionView,setVersionView]=useState<'content'|'compare'>('content');
  const [cursor,setCursor]=useState<string|null>(null);
  const [epoch,refresh]=useState(0);
  const [accountEnded,setAccountEnded]=useState(false);
  const [modal,setModal]=useState<{kind:'activity';item:Activity}|{kind:'version';id:string;activity?:Activity}|{kind:'create'}>();
  const [comparison,setComparison]=useState<string>('');
  const [confirmRestore,setConfirmRestore]=useState(false);
  const [restoreNotice,setRestoreNotice]=useState(false);
  const [versionsCreated,setVersionsCreated]=useState<VersionDetail[]>([]);
  const [name,setName]=useState(''),[note,setNote]=useState('');
  const tabsId=useId();
  const tabs={activity:useRef<HTMLButtonElement>(null),versions:useRef<HTMLButtonElement>(null)};
  useEffect(()=>watchAccountSession(()=>setAccountEnded(true),true),[]);
  const query=new URLSearchParams(Object.entries(applied).filter(([,value])=>value));
  if(cursor)query.set('cursor',cursor);
  const mode=accountEnded?'unopened':source;
  const remote=mode==='account';
  const listing=useHistoryRequest<HistoryPage<Activity|Version>>(scope,remote?'/'+tab+'?'+query:null,epoch);
  const activity=modal?.kind==='activity'?modal.item:null;
  const activityRevision=activity?activityRevisionId(activity,mode==='example'):null;
  const selected=modal?.kind==='version'?modal.id:activityRevision;
  const detailRead=useHistoryRequest<VersionDetail>(scope,remote&&selected?'/version/'+selected:null,epoch);
  const compareRead=useHistoryRequest<VersionDetail>(scope,remote&&comparison&&comparison!=='current'?'/version/'+comparison:null,epoch);
  const examples=[...versionsCreated,...exampleDetails];
  const detail=remote?(detailRead&&'result' in detailRead?detailRead.result:undefined):examples.find(entry=>entry.version.id===selected);
  const matchingActivityDetail=activity&&detail?.version.section===activity.section&&detail.version.number===activity.revision?detail:undefined;
  const activityBefore=mode==='example'&&activity&&matchingActivityDetail?exampleActivityBefore(activity):undefined;
  const compared=remote?(compareRead&&'result' in compareRead?compareRead.result:undefined):examples.find(entry=>entry.version.id===comparison);
  const endDate=applied.through, startDate=applied.from;
  const term=applied.search.trim().toLowerCase();
  const filteredExamples=(tab==='activity'?exampleActivities:examples.map(entry=>entry.version)).filter(item=>{
    const date=utcDay(item.at);
    if((startDate&&date<startDate)||(endDate&&date>endDate)||(applied.section&&item.section!==applied.section))return false;
    if('action' in item)return (!applied.action||item.action===applied.action)&&
      [activityTitle(item,locale),label(item.action,locale),label(item.section,locale),item.slot&&slotLabel(item.slot,locale)].some(value=>value?.toLowerCase().includes(term));
    return versionName(item,locale).toLowerCase().includes(term);
  });
  const offset=cursor?Number(cursor):0;
  const examplesPage=filteredExamples.slice(offset,offset+pageSize);
  const data=mode==='example'?{items:examplesPage,next:offset+pageSize<filteredExamples.length?String(offset+pageSize):null}:
    listing&&'result' in listing?listing.result:undefined;
  const state=accountEnded?'denied':mode==='unopened'?'unopened':mode==='example'||data?null:
    listing&&'error' in listing?listing.error:'loading';
  const statuses={
    loading:t('正在读取历史记录…','Loading history…'),
    denied:t('当前会话没有权限读取历史记录。','This session cannot access the history.'),
    unopened:t('本站历史业务暂未开放。','Site history is currently unavailable for this workspace.'),
    unavailable:t('历史记录服务暂不可用。','The history service is temporarily unavailable.'),
    failed:t('未能读取历史记录。','History could not be loaded.'),
  };
  function resetFilters(){
    setFilters(emptyFilters);setApplied(emptyFilters);setCursor(null);setDateFilter('all');
  }
  function switchTab(next:Tab){
    if(next!==tab){setTab(next);resetFilters();}
  }
  function close(){
    setModal(undefined);setComparison('');setConfirmRestore(false);setRestoreNotice(false);
  }
  function openVersion(id:string,from?:Activity){
    setVersionView('content');setComparison('');setConfirmRestore(false);setRestoreNotice(false);
    setModal({kind:'version',id,activity:from});
  }
  function describe(version:Version){
    const revision=versionName(version,locale);
    const section=version.name?label(version.section,locale)+' · '+t('修订 ','Revision ')+version.number:'';
    return [revision,section,dateTime(version.at,locale)+' UTC'].filter(Boolean).join(' · ');
  }
  const setFilter=(key:keyof Filters,value:string)=>setFilters(current=>({...current,[key]:value}));
  const dateConflict=dateFilter==='custom'&&!!filters.from&&!!filters.through&&filters.from>filters.through;
  const items=accountEnded?[]:data?.items??[];
  return <section className="history-workspace">
    <h1>{t('历史记录','History')}</h1>
    <div className="history-tabs" role="tablist" aria-label={t('历史记录类型','History type')}>
      {(['activity','versions'] as const).map(value=><button key={value} type="button" role="tab" ref={tabs[value]}
        id={tabsId+value} aria-selected={tab===value} aria-controls={tabsId+'panel'} tabIndex={tab===value?0:-1}
        onClick={()=>switchTab(value)} onKeyDown={event=>{
          const next=event.key==='Home'?'activity':event.key==='End'?'versions':
            ['ArrowLeft','ArrowRight'].includes(event.key)?value==='activity'?'versions':'activity':null;
          if(next){event.preventDefault();switchTab(next);tabs[next].current?.focus();}
        }}>{value==='activity'?t('活动记录','Activity log'):t('版本历史','Version history')}</button>)}
    </div>
    <section role="tabpanel" id={tabsId+'panel'} aria-labelledby={tabsId+tab}>
      {mode==='example'&&<p className="history-note">{t('示例数据 · 当前工作区可体验界面。真实历史服务尚未开放。','Sample data · Explore the interface in this workspace. Live history is currently closed.')}</p>}
      {mode!=='unopened'&&<form className="history-filters" onSubmit={event=>{
        event.preventDefault();if(dateConflict)return;
        setApplied({...filters,...historyDateRange(dateFilter,{from:filters.from,through:filters.through}),search:filters.search.trim()});
        setCursor(null);
      }}>
        <label className="history-search">{t('搜索','Search')}
          <span><svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6">
            <circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/>
          </svg><input type="search" maxLength={80} placeholder={t('搜索历史记录','Search history')} value={filters.search}
            onChange={event=>setFilter('search',event.target.value)}/></span>
        </label>
        <FilterMenu title={t('栏目','Section')} value={filters.section} onChange={value=>setFilter('section',value)}
          options={[[ '',t('全部栏目','All sections')],...sections.map(section=>[section,label(section,locale)] as const)]}/>
        {tab==='activity'&&<FilterMenu title={t('操作','Action')} value={filters.action} onChange={value=>setFilter('action',value)}
          options={[[ '',t('全部操作','All actions')],...actions.map(action=>[action,label(action,locale)] as const)]}/>}
        <FilterMenu title={t('日期 (UTC)','Date (UTC)')} value={dateFilter} onChange={value=>setDateFilter(value as DateFilter)}
          options={[['all',t('全部日期','All dates')],['week',t('最近 7 天','Last 7 days')],['month',t('最近 30 天','Last 30 days')],
            ['custom',t('自定义日期','Custom range')]]}/>
        {dateFilter==='custom'&&(['from','through'] as const).map(key=><label className="history-date" key={key}>
          {key==='from'?t('起始日期 (UTC)','From (UTC)'):t('结束日期 (UTC)','Through (UTC)')}
          <input type="date" value={filters[key]} onChange={event=>setFilter(key,event.target.value)}/>
        </label>)}
        <div className="history-filter-actions">
          <button type="submit" className="dashboard-action dashboard-action-primary" disabled={dateConflict}>{t('应用筛选','Apply filters')}</button>
          <button type="button" className="dashboard-action" onClick={resetFilters}>{t('重置','Reset')}</button>
        </div>
      </form>}
      {dateConflict&&<p role="alert">{t('结束日期必须晚于或等于起始日期。','Choose an end date on or after the start date.')}</p>}
      {tab==='versions'&&mode==='example'&&<div className="history-version-actions">
        <button className="dashboard-action dashboard-action-secondary" onClick={event=>{event.currentTarget.focus();setName('');setNote('');setModal({kind:'create'});}}>
          {t('创建示例版本','Create sample version')}
        </button>
      </div>}
      {state&&<p role="status" className="history-status">{statuses[state]}{['failed','unavailable'].includes(state)&&
        <button className="dashboard-action" onClick={()=>refresh(epoch+1)}>{t('重试','Retry')}</button>}</p>}
      {!state&&!items.length&&<p className="history-status">{tab==='activity'?t('暂无符合条件的活动。','No matching activity.'):t('暂无符合条件的版本。','No matching versions.')}</p>}
      {!!items.length&&<ol className={'history-list '+(tab==='activity'?'history-timeline':'history-versions')}>
        {items.map((item,index)=>{
          const newDay=index===0||utcDay(item.at)!==utcDay(items[index-1].at);
          if('action' in item)return <li key={item.id}>
            {newDay&&<h3 className="history-day">{dayLabel(item.at,locale)}</h3>}
            <button className="history-row" onClick={event=>{event.currentTarget.focus();setModal({kind:'activity',item});}}>
              <span className="history-row-icon"><ActionIcon action={item.action}/></span>
              <span className="history-row-copy"><strong>{activityTitle(item,locale)}</strong>
                <span className="history-note">{label(item.section,locale)}{item.revision!==undefined?' · '+t('修订 ','Revision ')+item.revision:''}</span>
              </span>
              <time dateTime={item.at} title={dateTime(item.at,locale)+' UTC'}>{clockTime(item.at,locale)}</time>
              <span className="history-row-cta">{t('详情','Details')}</span>
            </button>
          </li>;
          return <li key={item.id}>
            <button className="history-row" onClick={event=>{event.currentTarget.focus();openVersion(item.id);}}>
              <span className="history-row-icon"><ActionIcon/></span>
              <span className="history-row-copy"><strong>{versionName(item,locale)}</strong>
                <span className="history-note">{item.name?label(item.section,locale)+' · ':''}
                  {item.kind==='named'?t('命名示例','Named sample'):label(item.kind,locale)}</span>
              </span>
              <time dateTime={item.at}>{dateTime(item.at,locale)} UTC</time>
              <span className="history-row-cta">{t('查看版本','View version')}</span>
            </button>
          </li>;
        })}
      </ol>}
      {data&&(cursor||data.next)&&<div className="history-pagination">
        {cursor&&<button className="dashboard-action" onClick={()=>setCursor(null)}>{t('回到第一页','First page')}</button>}
        {data.next&&<button className="dashboard-action" onClick={()=>setCursor(data.next)}>{t('下一页','Next page')}</button>}
      </div>}
    </section>
    {!accountEnded&&modal&&<HistoryDialog close={close}
      view={modal.kind==='activity'?modal.item.id:modal.kind==='version'?modal.id:'create'}
      title={activity?activityTitle(activity,locale):
        modal.kind==='version'?(detail?versionName(detail.version,locale):t('查看历史版本','View history version')):
          t('创建示例版本','Create sample version')}>
      {activity&&<>
        <dl className="history-meta">
          <div><dt>{t('时间','Time')}</dt><dd>{dateTime(activity.at,locale)} UTC</dd></div>
          <div><dt>{t('栏目','Section')}</dt><dd>{label(activity.section,locale)}</dd></div>
          <div><dt>{t('结果','Result')}</dt><dd>{mode==='example'?t('示例活动','Sample activity'):t('已提交','Committed')}</dd></div>
          {activity.revision!==undefined&&<div><dt>{t('修订','Revision')}</dt><dd>{activity.revision}</dd></div>}
          {activity.slot&&<div><dt>{t('文件引用','File reference')}</dt><dd>{slotLabel(activity.slot,locale)}</dd></div>}
        </dl>
        {matchingActivityDetail?
          activityBefore?<><h3>{t('本次变化','Changes in this activity')}</h3>
            <Comparison before={activityBefore.content} after={matchingActivityDetail.content}
              sources={[describe(activityBefore.version),describe(matchingActivityDetail.version)]}/>
          </>:<><h3>{t('相关修订','Related revision')}</h3>
            <p className="history-note">{t('无法确认本次操作的前一修订，以下为已知的相关修订。','The preceding revision for this activity could not be verified. The related revision is shown below.')}</p>
            <ContentView content={matchingActivityDetail.content}/>
          </>:
          <p className="history-note" role="status">{!activityRevision?
            t('此活动没有可查看的关联修订。','This activity has no related revision to view.'):
            detailRead&&'error' in detailRead?statuses[detailRead.error]:
              remote&&!detail?statuses.loading:t('关联修订不可用。','The related revision is unavailable.')}</p>}
        {matchingActivityDetail&&<div className="history-version-actions">
          <button className="dashboard-action dashboard-action-secondary" onClick={()=>openVersion(matchingActivityDetail.version.id,activity)}>
            {t('查看完整版本','View full version')}
          </button>
        </div>}
      </>}
      {modal.kind==='version'&&<>
        {modal.activity&&<button className="dashboard-action dashboard-action-secondary history-back" onClick={()=>{
          const item=modal.activity;
          if(item){setComparison('');setModal({kind:'activity',item});}
        }}>{t('返回活动详情','Back to activity')}</button>}
        {!detail&&<p role="status">{detailRead&&'error' in detailRead?statuses[detailRead.error]:statuses.loading}</p>}
        {detail&&<>
          <p className="history-note">{label(detail.version.section,locale)} · {t('修订 ','Revision ')}{detail.version.number} · {dateTime(detail.version.at,locale)} UTC</p>
          {detail.version.note&&<LongValue value={detail.version.note}/>}
          <div className="history-version-actions">
            <button className="dashboard-action" aria-pressed={versionView==='content'} onClick={()=>{
              setVersionView('content');setComparison('');
            }}>{t('完整内容','Full content')}</button>
            <button className="dashboard-action" aria-pressed={versionView==='compare'} onClick={()=>setVersionView('compare')}>
              {t('比较差异','Compare changes')}
            </button>
            {mode==='example'&&<button className="dashboard-action" onClick={()=>{setConfirmRestore(!confirmRestore);setRestoreNotice(false);}}>
              {t('预览示例恢复','Preview sample restore')}
            </button>}
          </div>
          {confirmRestore&&<section className="history-confirm">
            <h3>{t('确认恢复范围','Review restore scope')}</h3>
            <p>{describe(detail.version)}</p>
            {!!detail.content.files.length&&<ul>{detail.content.files.map(file=><li key={file.slot}>{slotLabel(file.slot,locale)} · {file.name}</li>)}</ul>}
            <p>{readWorkspaceSnapshot(scope)?.dirtyModules.length?
              t('当前有未保存修改。示例确认不会覆盖这些修改。','You have unsaved edits. The sample confirmation leaves them intact.'):
              t('此操作仅演示恢复确认。','This interaction demonstrates restore confirmation.')}</p>
            {detail.current&&<details><summary>{t('查看示例恢复影响','View sample restore impact')}</summary>
              <Comparison before={detail.current} after={detail.content} sources={[t('当前示例内容','Current sample'),describe(detail.version)]}/>
            </details>}
            <div className="history-version-actions">
              <button className="dashboard-action" onClick={()=>setConfirmRestore(false)}>{t('取消','Cancel')}</button>
              <button className="dashboard-action dashboard-action-primary" onClick={()=>{setConfirmRestore(false);setRestoreNotice(true);}}>
                {t('确认示例','Confirm sample')}
              </button>
            </div>
          </section>}
          {restoreNotice&&<p role="status">{t('示例确认完成。当前草稿与历史记录均保持原样。','Sample confirmed. Your current draft and history are intact.')}</p>}
          {versionView==='content'?<ContentView content={detail.content}/>:<>
            <div className="history-version-actions">
              <ComparePicker key={detail.version.id} scope={scope} detail={detail} example={mode==='example'} options={examples.map(entry=>entry.version)}
                comparison={comparison} onCompare={setComparison} epoch={epoch}/>
            </div>
            {comparison==='current'&&detail.current&&<Comparison before={detail.content} after={detail.current}
              sources={[describe(detail.version),t(mode==='example'?'当前示例内容':'当前已保存栏目',mode==='example'?'Current sample':'Current saved section')]}/>}
            {comparison&&comparison!=='current'&&(compared&&compared.version.section===detail.version.section?
              (()=>{
                const ordered=historicalOrder(detail.version,compared.version);
                const otherFirst=ordered[0].id===compared.version.id;
                return <Comparison before={otherFirst?compared.content:detail.content} after={otherFirst?detail.content:compared.content}
                  sources={[describe(ordered[0]),describe(ordered[1])]}/>;
              })():<p role="status">{compareRead&&'error' in compareRead?statuses[compareRead.error]:statuses.loading}</p>)}
          </>}
        </>}
      </>}
      {modal.kind==='create'&&<>
        <p>{t('示例版本使用示例数据，当前编辑内容不会纳入。','Sample versions use sample data and leave your edits untouched.')}</p>
        <form className="history-create" onSubmit={event=>{
          event.preventDefault();
          if(!name.trim()||mode!=='example')return;
          const base=exampleDetails[0],version={...base.version,id:crypto.randomUUID(),at:new Date().toISOString(),
            name:name.trim(),note:note.trim()||undefined,number:versionsCreated.length+3};
          setVersionsCreated([{...base,version},...versionsCreated]);setCursor(null);close();
        }}>
          <label>{t('版本名称','Version name')}<input required maxLength={80} value={name} onChange={event=>setName(event.target.value)}/></label>
          <label>{t('备注','Note')}<textarea maxLength={500} value={note} onChange={event=>setNote(event.target.value)}/></label>
          <button className="dashboard-action dashboard-action-primary" disabled={!name.trim()}>{t('创建示例版本','Create sample version')}</button>
        </form>
      </>}
    </HistoryDialog>}
  </section>;
}
