'use client';

import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {useUiLocale} from './ui-locale';
import {watchAccountSession} from '../../lib/account/session-change';
import {readWorkspaceSnapshot} from './workspace-draft';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto';
import {actions,compareHistory,historyPath,sections,type Activity,type Content,type HistoryPage,type Version,type VersionDetail} from '../../lib/history/model';
import {exampleActivities,exampleDetails} from '../../lib/history/examples';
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
const utcDay=(at:string)=>new Date(at).toISOString().slice(0,10);
const dayLabel=(at:string,locale:Locale)=>new Intl.DateTimeFormat(locale==='zh'?'zh-CN':'en',{dateStyle:'long',timeZone:'UTC'}).format(new Date(at));
const versionName=(version:Version,locale:Locale)=>version.name??label(version.section,locale)+' · '+label(version.kind,locale)+' '+version.number;
const slotLabel=(slot:string,locale:Locale)=>labels[slot]||slot.startsWith('project:')?label(slot,locale):label('files',locale);
const pageSize=6;

function useHistoryRequest<T>(scope:string,path:string|null,epoch:number){
  const [state,setState]=useState<State<T>>();
  const key=scope+'|'+epoch+'|'+path;
  useEffect(()=>{
    if(!path)return;
    const controller=new AbortController();
    const stop=watchAccountSession(()=>controller.abort(),true);
    void (async()=>{
      try{
        const response=await fetch(historyPath+path,{cache:'no-store',credentials:'same-origin',redirect:'error',
          signal:controller.signal,headers:{[workspaceScopeHeader]:scope}});
        if(controller.signal.aborted)return;
        if(!response.ok){
          const error=response.status===401||response.status===403||response.status===409?'denied':
            response.status===404?'unopened':response.status===503?'unavailable':'failed';
          setState({key,error});
          return;
        }
        if(response.headers.get(workspaceScopeHeader)!==scope){setState({key,error:'denied'});return;}
        const result=await response.json() as T;
        if(!controller.signal.aborted)setState({key,result});
      }catch{
        if(!controller.signal.aborted)setState({key,error:'failed'});
      }
    })();
    return ()=>{controller.abort();stop();};
  },[key,path,scope]);
  return state?.key===key?state:undefined;
}

function HistoryDialog({title,children,close}:{title:string;children:ReactNode;close:()=>void}){
  const {locale}=useUiLocale(),dialog=useRef<HTMLDialogElement>(null),closeButton=useRef<HTMLButtonElement>(null);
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
  return <dialog ref={dialog} className="history-dialog" aria-labelledby={heading} onCancel={event=>{event.preventDefault();close();}}>
    <header><h2 id={heading}>{title}</h2><button className="dashboard-action" ref={closeButton} onClick={close}>{locale==='zh'?'关闭':'Close'}</button></header>
    {children}
  </dialog>;
}

function ContentView({content}:{content:Content}){
  const {locale}=useUiLocale();
  const fields=(items:Content['fields'])=><dl className="history-fields">{items.map(field=><div key={JSON.stringify([field.key,field.locale])}>
    <dt>{label(field.key,locale)}{field.locale?' · '+field.locale.toUpperCase():''}</dt><dd>{field.value||'—'}</dd>
  </div>)}</dl>;
  const t=(zh:string,en:string)=>locale==='zh'?zh:en;
  return <>
    {!content.fields.length&&!content.groups.length&&!content.files.length&&<p>{t('此修订没有可显示的内容。','This revision has no content to display.')}</p>}
    {fields(content.fields)}
    {content.groups.map(group=><section key={group.key}><h3>{label(group.key,locale)}</h3>
      <ol className="history-records">{group.items.map(item=><li key={item.id}>{fields(item.fields)}</li>)}</ol>
    </section>)}
    {!!content.files.length&&<section><h3>{t('文件引用','File references')}</h3><ul className="history-list">
      {content.files.map(file=><li key={file.slot}><strong>{slotLabel(file.slot,locale)}</strong><span>{file.name} · {file.version}</span></li>)}
    </ul><p className="history-note">{t('此处仅显示历史引用。文件读取需要独立授权。','Historical references only. File access requires separate authorization.')}</p></section>}
  </>;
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
      {state&&'error' in state&&<span className="history-note" role="status">{t('无法读取更多比较对象。','More comparisons could not be loaded.')}</span>}
    </div>}
  </>;
}

function Comparison({before,after}:{before:Content;after:Content}){
  const {locale}=useUiLocale();
  const t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const changes=compareHistory(before,after);
  if(!changes.length)return <p>{t('这两个来源没有差异。','There are no changes between these sources.')}</p>;
  return <ol className="history-list history-changes">
    {changes.map((change,index)=>{
      const rowTitle=change.entryTitle?.find(field=>field.locale===locale)?.value??change.entryTitle?.[0]?.value;
      return <li key={index}><div>
      <strong>{label(change.kind,locale)}{change.field?' · '+label(change.field,locale):''}</strong>
      {change.locale&&<span lang={change.locale}>{change.locale.toUpperCase()}</span>}
      {change.group&&<span>{label(change.group,locale)}{rowTitle?' · '+rowTitle.slice(0,120):''}</span>}
    </div>
    <div className="history-difference">
      <section><h4>{t('原内容','Before')}</h4><p>{change.before??'—'}</p></section>
      <section><h4>{t('新内容','After')}</h4><p>{change.after??'—'}</p></section>
    </div></li>;})}
  </ol>;
}

export function HistoryWorkspace({source,scope}:{source:Source;scope:string}){
  const {locale}=useUiLocale();
  const t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const [tab,setTab]=useState<Tab>('activity');
  const [filters,setFilters]=useState(emptyFilters), [applied,setApplied]=useState(emptyFilters);
  const [cursor,setCursor]=useState<string|null>(null);
  const [epoch,refresh]=useState(0);
  const [accountEnded,setAccountEnded]=useState(false);
  const [modal,setModal]=useState<{kind:'activity';item:Activity}|{kind:'version';id:string}|{kind:'create'}>();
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
  const selected=modal?.kind==='version'?modal.id:null;
  const detailRead=useHistoryRequest<VersionDetail>(scope,remote&&selected?'/version/'+selected:null,epoch);
  const compareRead=useHistoryRequest<VersionDetail>(scope,remote&&comparison&&comparison!=='current'?'/version/'+comparison:null,epoch);
  const examples=[...versionsCreated,...exampleDetails];
  const detail=remote?(detailRead&&'result' in detailRead?detailRead.result:undefined):examples.find(entry=>entry.version.id===selected);
  const compared=remote?(compareRead&&'result' in compareRead?compareRead.result:undefined):examples.find(entry=>entry.version.id===comparison);
  const endDate=applied.through, startDate=applied.from;
  const term=applied.search.trim().toLowerCase();
  const filteredExamples=(tab==='activity'?exampleActivities:examples.map(entry=>entry.version)).filter(item=>{
    const date=utcDay(item.at);
    if((startDate&&date<startDate)||(endDate&&date>endDate)||(applied.section&&item.section!==applied.section))return false;
    if('action' in item)return (!applied.action||item.action===applied.action)&&
      [label(item.action,locale),label(item.section,locale),item.slot&&slotLabel(item.slot,locale)].some(value=>value?.toLowerCase().includes(term));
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
  function switchTab(next:Tab){
    setTab(next);setFilters(emptyFilters);setApplied(emptyFilters);setCursor(null);
  }
  function close(){
    setModal(undefined);setComparison('');setConfirmRestore(false);setRestoreNotice(false);
  }
  function openVersion(id:string){
    setComparison('');setConfirmRestore(false);setRestoreNotice(false);setModal({kind:'version',id});
  }
  const dateConflict=!!filters.from&&!!filters.through&&filters.from>filters.through;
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
        event.preventDefault();if(dateConflict)return;setApplied({...filters,search:filters.search.trim()});setCursor(null);
      }}>
        <label>{t('搜索','Search')}<input type="search" maxLength={80} value={filters.search} onChange={event=>setFilters({...filters,search:event.target.value})}/></label>
        <label>{t('栏目','Section')}<select value={filters.section} onChange={event=>setFilters({...filters,section:event.target.value})}>
          <option value="">{t('全部栏目','All sections')}</option>{sections.map(section=><option key={section} value={section}>{label(section,locale)}</option>)}
        </select></label>
        {tab==='activity'&&<label>{t('操作','Action')}<select value={filters.action} onChange={event=>setFilters({...filters,action:event.target.value})}>
          <option value="">{t('全部操作','All actions')}</option>{actions.map(action=><option key={action} value={action}>{label(action,locale)}</option>)}
        </select></label>}
        <label>{t('起始日期 (UTC)','From (UTC)')}<input type="date" value={filters.from} onChange={event=>setFilters({...filters,from:event.target.value})}/></label>
        <label>{t('结束日期 (UTC)','Through (UTC)')}<input type="date" value={filters.through} onChange={event=>setFilters({...filters,through:event.target.value})}/></label>
        <button className="dashboard-action" disabled={dateConflict}>{t('应用筛选','Apply filters')}</button>
      </form>}
      {dateConflict&&<p role="alert">{t('结束日期必须晚于或等于起始日期。','Choose an end date on or after the start date.')}</p>}
      {tab==='versions'&&mode!=='unopened'&&<div className="history-version-actions">
        <button className="dashboard-action" onClick={event=>{event.currentTarget.focus();setName('');setNote('');setModal({kind:'create'});}}>{t('创建版本','Create version')}</button>
      </div>}
      {state&&<p role="status" className="history-status">{statuses[state]}{['failed','unavailable'].includes(state)&&
        <button className="dashboard-action" onClick={()=>refresh(epoch+1)}>{t('重试','Retry')}</button>}</p>}
      {!state&&!items.length&&<p className="history-status">{tab==='activity'?t('暂无符合条件的活动。','No matching activity.'):t('暂无符合条件的版本。','No matching versions.')}</p>}
      {!!items.length&&<ul className="history-list">
        {items.map((item,index)=>{
          const newDay=index===0||utcDay(item.at)!==utcDay(items[index-1].at);
          return <li key={item.id}>
            {tab==='activity'&&newDay&&<h3 className="history-day">{dayLabel(item.at,locale)}</h3>}
            <button className="history-row" onClick={event=>{event.currentTarget.focus();if('action' in item)setModal({kind:'activity',item});else openVersion(item.id);}}>
              <span><strong>{'action' in item?label(item.action,locale)+' · '+label(item.section,locale):versionName(item,locale)}</strong>
              <span className="history-note">{'action' in item?(item.slot?slotLabel(item.slot,locale):t('已提交','Committed')):
                label(item.kind,locale)+' · '+label(item.section,locale)+' · '+item.number}</span></span>
              <time dateTime={item.at}>{dateTime(item.at,locale)}</time>
            </button>
          </li>;
        })}
      </ul>}
      {data&&(cursor||data.next)&&<div className="history-pagination">
        {cursor&&<button className="dashboard-action" onClick={()=>setCursor(null)}>{t('回到第一页','First page')}</button>}
        {data.next&&<button className="dashboard-action" onClick={()=>setCursor(data.next)}>{t('下一页','Next page')}</button>}
      </div>}
    </section>
    {!accountEnded&&modal?.kind==='activity'&&<HistoryDialog title={label(modal.item.action,locale)} close={close}>
      <p>{label(modal.item.section,locale)} · {dateTime(modal.item.at,locale)}</p>
      <p>{t('已提交','Committed')}{modal.item.revision!==undefined?' · '+label('revision',locale)+' '+modal.item.revision:''}</p>
      {modal.item.slot&&<p>{slotLabel(modal.item.slot,locale)}</p>}
      {modal.item.versionId&&<button className="dashboard-action" onClick={()=>openVersion(modal.item.versionId!)}>{t('查看相关版本','View related version')}</button>}
    </HistoryDialog>}
    {!accountEnded&&modal?.kind==='version'&&<HistoryDialog title={detail?versionName(detail.version,locale):t('查看历史版本','View history version')} close={close}>
      {!detail&&<p role="status">{detailRead&&'error' in detailRead?statuses[detailRead.error]:statuses.loading}</p>}
      {detail&&<>
        <p className="history-note">{label(detail.version.kind,locale)} · {label(detail.version.section,locale)} · {dateTime(detail.version.at,locale)}</p>
        {detail.version.note&&<p className="history-long">{detail.version.note}</p>}
        <ContentView content={detail.content}/>
        <div className="history-version-actions">
          <ComparePicker key={detail.version.id} scope={scope} detail={detail} example={mode==='example'} options={examples.map(entry=>entry.version)}
            comparison={comparison} onCompare={setComparison} epoch={epoch}/>
          <button className="dashboard-action" onClick={()=>{setConfirmRestore(!confirmRestore);setRestoreNotice(false);}}>{t('恢复为草稿','Restore to draft')}</button>
        </div>
        {comparison==='current'&&detail.current&&<Comparison before={detail.content} after={detail.current}/>}
        {comparison&&comparison!=='current'&&(compared&&compared.version.section===detail.version.section?
          <Comparison before={detail.content} after={compared.content}/>:
          <p role="status">{compareRead&&'error' in compareRead?statuses[compareRead.error]:statuses.loading}</p>)}
        {confirmRestore&&<section className="history-confirm">
          <h3>{t('确认恢复范围','Review restore scope')}</h3>
          <p>{versionName(detail.version,locale)} · {label(detail.version.section,locale)}</p>
          {!!detail.content.files.length&&<ul>{detail.content.files.map(file=><li key={file.slot}>{slotLabel(file.slot,locale)} · {file.name}</li>)}</ul>}
          <p>{readWorkspaceSnapshot(scope)?.dirtyModules.length?t('当前有未保存修改。示例确认不会覆盖这些修改。','You have unsaved edits. The sample confirmation leaves them intact.'):
            t('恢复需要经过验证的草稿事务。','Restore requires a validated draft transaction.')}</p>
          <button className="dashboard-action" onClick={()=>setConfirmRestore(false)}>{t('取消','Cancel')}</button>
          {mode==='example'&&<button className="dashboard-action" onClick={()=>{setConfirmRestore(false);setRestoreNotice(true);}}>{t('确认示例','Confirm sample')}</button>}
          {mode==='account'&&<p role="status">{t('真实恢复尚未开放。','Live restore is closed.')}</p>}
        </section>}
        {restoreNotice&&<p role="status">{t('示例确认完成。当前草稿与历史记录均保持原样。','Sample confirmed. Your current draft and history are intact.')}</p>}
      </>}
    </HistoryDialog>}
    {!accountEnded&&modal?.kind==='create'&&<HistoryDialog title={t('创建版本','Create version')} close={close}>
      <p>{t('正式版本使用已保存的内容。当前未保存的表单编辑不会纳入。','A live version uses saved content and excludes unsaved form edits.')}</p>
      {mode==='account'?<p role="status">{t('整站一致快照合同尚未开放。','The consistent whole-site snapshot operation is closed.')}</p>:
        <form className="history-create" onSubmit={event=>{
          event.preventDefault();
          if(!name.trim())return;
          const base=exampleDetails[0],version={...base.version,id:crypto.randomUUID(),at:new Date().toISOString(),
            name:name.trim(),note:note.trim()||undefined,number:versionsCreated.length+3};
          setVersionsCreated([{...base,version},...versionsCreated]);setCursor(null);close();
        }}>
          <label>{t('版本名称','Version name')}<input required maxLength={80} value={name} onChange={event=>setName(event.target.value)}/></label>
          <label>{t('备注','Note')}<textarea maxLength={500} value={note} onChange={event=>setNote(event.target.value)}/></label>
          <button className="dashboard-action" disabled={!name.trim()}>{t('创建示例版本','Create sample version')}</button>
        </form>}
    </HistoryDialog>}
  </section>;
}
