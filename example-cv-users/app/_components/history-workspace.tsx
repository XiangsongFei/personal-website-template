'use client';

import {createContext,useContext,useCallback,useEffect,useEffectEvent,useId,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {useRouter} from 'vinext/shims/navigation';
import {WorkspaceLink} from './workspace-link';
import {publicationExampleActivities,publicationExampleDetails} from '../../lib/history/publication-examples';
import {publicationHistoryHref,type HistoryTab} from '../../lib/history/publication-location';
import {useUiLocale} from './ui-locale';
import {watchAccountSession} from '../../lib/account/session-change';
import {readWorkspaceSnapshot} from './workspace-draft';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto';
import {actions,compareHistory,historyPath,sections,type Activity,type Content,type HistoryPage,type Version,type VersionDetail} from '../../lib/history/model';
import {exampleActivities,exampleDetails,exampleVersionName,exampleActivityBefore} from '../../lib/history/examples';
import {activityRevisionId,historicalOrder,BEIJING_TIME_ZONE,beijingDay,beijingZoneLabel,historyDateRange,historyUtcEnvelope,inBeijingDateRange,type DateFilter} from '../../lib/history/reading';
import {useSiteVersionHistory} from './use-site-version-history';
import {MediaMenu} from './media-menu';
import {HistoryFile,HistorySamples} from './history-file';
import './history-workspace.css';

type Locale='zh'|'en';
type Source='example'|'account'|'unopened';
type Tab=HistoryTab;
const publicationActions=['publish','update-publication','unpublish','republish'] as const;
type Filters={search:string;section:string;action:string;from:string;through:string};
type HistoryFailure='denied'|'unavailable'|'failed'|'unopened'|'invalid-page';
type State<T>={key:string;result:T}|{key:string;error:'loading'|HistoryFailure};
const emptyFilters:Filters={search:'',section:'',action:'',from:'',through:''};
const sectionLabels:Record<string,[string,string]>={
  profile:['个人资料','Profile'],introduction:['个人介绍','Introduction'],education:['教育经历','Education'],
  experience:['工作经历','Experience'],projects:['项目经历','Projects'],skills:['技能','Skills'],awards:['荣誉奖项','Awards'],
  contact:['联系信息','Contact'],links:['链接','Links'],'site-text':['网站文字','Website text'],files:['文件','Files'],publication:['网站发布','Publication'],
};
const actionLabels:Record<string,[string,string]>={
  save:['保存','Saved'],upload:['上传文件','Uploaded file'],assign:['更新文件引用','Updated file reference'],
  remove:['移除文件引用','Removed file reference'],'create-version':['创建版本','Created version'],
  restore:['恢复为草稿','Restored to draft'],publish:['发布网站','Published'],unpublish:['撤回发布','Unpublished'],
  'update-publication':['更新发布','Updated publication'],republish:['重新发布','Republished'],
  'create-share':['创建简历分享','Created résumé share'],'revoke-share':['撤销简历分享','Revoked résumé share'],
};
const labels:Record<string,[string,string]>={
  ...sectionLabels,...actionLabels,title:['标题','Title'],description:['说明','Description'],name:['名称','Name'],
  text:['正文','Text'],method:['方法','Method'],organization:['机构','Organization'],program:['专业','Program'],
  period:['期间','Period'],items:['技能项','Skills'],year:['年份','Year'],category:['类别','Category'],
  detail:['详情','Details'],focus:['求职方向','Focus'],status:['求职状态','Availability'],statusType:['状态类型','Status'],
  records:['记录','Entries'],avatar:['头像','Portrait'],'pdf-zh':['中文 PDF','Chinese PDF'],'pdf-en':['英文 PDF','English PDF'],
  added:['新增','Added'],changed:['修改','Changed'],removed:['删除','Removed'],moved:['排序变化','Reordered'],file:['文件引用变更','File reference changed'],
  appearance:['外观','Appearance'],palette:['配色','Palette'],font:['字体','Font'],layout:['排版','Layout'],
  hidden:['隐藏栏目','Hidden sections'],'method-pairs':['双语方法配对','Bilingual method pairs'],
  revision:['栏目修订','Section revision'],named:['重要版本','Named version'],published:['发布快照','Publication snapshot'],
};
const label=(key:string,locale:Locale):string=>{
  const group=key.indexOf('/');
  if(group>0)return label(key.slice(0,group),locale)+' · '+label(key.slice(group+1),locale);
  const entry=labels[key]??(key.startsWith('project:')?['项目图片','Project image']:
    key.startsWith('methods:')?['项目方法','Project methods']:undefined);
  return entry?.[locale==='zh'?0:1]??key.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/(^|[-_])\w/g,text=>text.replace(/[-_]/,' ').toUpperCase());
};
const dateTime=(at:string,locale:Locale)=>new Intl.DateTimeFormat(locale==='zh'?'zh-CN':'en',{dateStyle:'medium',timeStyle:'short',timeZone:BEIJING_TIME_ZONE}).format(new Date(at));
const clockTime=(at:string,locale:Locale)=>new Intl.DateTimeFormat(locale==='zh'?'zh-CN':'en',{timeStyle:'short',timeZone:BEIJING_TIME_ZONE}).format(new Date(at));
const dayLabel=(at:string,locale:Locale)=>new Intl.DateTimeFormat(locale==='zh'?'zh-CN':'en',{dateStyle:'long',timeZone:BEIJING_TIME_ZONE}).format(new Date(at));
const versionName=(version:Version,locale:Locale)=>exampleVersionName(version.id,locale)??version.name??
  (version.kind==='published'?(locale==='zh'?'发布快照 '+version.number:'Publication snapshot '+version.number):
  locale==='zh'?label(version.section,locale)+' · 第 '+version.number+' 次保存':label(version.section,locale)+' · Save '+version.number);
const slotLabel=(slot:string,locale:Locale)=>labels[slot]||slot.startsWith('project:')?label(slot,locale):label('files',locale);
const pageSize=6;

function useHistoryRequest<T>(scope:string,path:string|null,epoch:number,onFailure?:(failure:HistoryFailure)=>void){
  const key=scope+'|'+epoch+'|'+path;
  const [state,setState]=useState<State<T>>({key,error:'loading'});
  const deliver=useEffectEvent((next:State<T>)=>{
    if(next.key!==key)return;
    setState(next);
    if('error' in next&&next.error!=='loading')onFailure?.(next.error);
  });
  useEffect(()=>{
    if(!path)return;
    const controller=new AbortController();
    const stop=watchAccountSession(()=>controller.abort(),true);
    const settle=(next:State<T>)=>{if(!controller.signal.aborted)deliver(next);};
    void (async()=>{
      try{
        const response=await fetch(historyPath+path,{cache:'no-store',credentials:'same-origin',redirect:'error',
          signal:controller.signal,headers:{[workspaceScopeHeader]:scope}});
        if(controller.signal.aborted)return;
        if(!response.ok){
          const error=response.status===401||response.status===403||response.status===409?'denied':
            response.status===404?'unopened':response.status===503?'unavailable':
            response.status===400&&new URLSearchParams(path.split('?')[1]).has('cursor')?'invalid-page':'failed';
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

export function HistoryDialog({title,children,close,view}:{title:string;children:ReactNode;close:()=>void;view:string}){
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
  return <dialog ref={dialog} className="history-dialog" aria-labelledby={heading} onCancel={event=>{
    if(event.target!==event.currentTarget||event.defaultPrevented)return;
    event.preventDefault();close();
  }}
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

// S4.10 dialog structure is shared by the sample and the real scoped history.
export function HistoryActivityLayout({time,result,children,action}:{time?:string;result:string;children:ReactNode;action?:ReactNode}){
  const {locale}=useUiLocale();
  return <>
    <dl className="history-meta">
      {time&&<div><dt>{locale==='zh'?'时间':'Time'}</dt><dd>{time}</dd></div>}
      <div><dt>{locale==='zh'?'结果':'Result'}</dt><dd>{result}</dd></div>
    </dl>
    {children}
    {action&&<div className="history-version-actions">{action}</div>}
  </>;
}

export function HistoryVersionToolbar({meta,note,compare,onContent,onCompare,restore}:{meta?:ReactNode;note?:string;
  compare:boolean;onContent:()=>void;onCompare:()=>void;restore?:ReactNode}){
  const {locale}=useUiLocale();
  return <>
    {meta&&<p className="history-note">{meta}</p>}
    {note&&<LongValue value={note}/>}
    <div className="history-version-actions">
      <button className="dashboard-action" aria-pressed={!compare} onClick={onContent}>{locale==='zh'?'版本内容':'Saved content'}</button>
      <button className="dashboard-action" aria-pressed={compare} onClick={onCompare}>{locale==='zh'?'比较版本':'Compare versions'}</button>
      {restore}
    </div>
  </>;
}

export function HistoryRestoreLayout({subject,beforeNotice,notice,impactLabel,impact,confirmLabel,cancel,confirm,busy=false,blocked=false,feedback}:{
  subject:string;beforeNotice?:ReactNode;notice:string;impactLabel:string;impact?:ReactNode;confirmLabel:string;
  cancel:()=>void;confirm:()=>void;busy?:boolean;blocked?:boolean;feedback?:ReactNode}){
  const {locale}=useUiLocale();
  const [expanded,setExpanded]=useState(false);
  return <section className="history-confirm">
    <h3>{locale==='zh'?'确认恢复范围':'Review restore scope'}</h3>
    <p>{subject}</p>
    {beforeNotice}
    <p>{notice}</p>
    {impact&&<details onToggle={event=>setExpanded(event.currentTarget.open)}>
      <summary>{impactLabel}</summary>
      {expanded&&impact}
    </details>}
    <div className="history-version-actions">
      <button className="dashboard-action" type="button" disabled={busy} onClick={cancel}>{locale==='zh'?'取消':'Cancel'}</button>
      <button className="dashboard-action dashboard-action-primary" type="button" disabled={busy||blocked} onClick={confirm}>{confirmLabel}</button>
    </div>
    {feedback}
  </section>;
}

function LongValue({value}:{value?:string}){
  const {locale}=useUiLocale();
  if(!value)return <span>—</span>;
  if(value.length<=180&&value.split('\n').length<=4)return <span className="history-long">{value}</span>;
  return <details className="history-disclosure"><summary>
    <span className="history-value-preview">{value.slice(0,150)}…</span>
    <span className="history-expand">{locale==='zh'?'展开全文':'Read full text'}</span>
    <span className="history-collapse">{locale==='zh'?'收起全文':'Show less'}</span>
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

export function ContentView({content}:{content:Content}){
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
      {content.files.map(file=><li key={file.slot+':'+file.version}>
        <HistoryFile file={file} label={slotLabel(file.slot,locale)}/>
      </li>)}
    </ul></section>}
  </div>;
}

export function ActionIcon({action}:{action?:Activity['action']}){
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
    'update-publication':['更新了网站发布','Updated the publication'],republish:['重新发布了网站','Republished the site'],
    'create-share':['创建了简历分享','Created a résumé share'],'revoke-share':['撤销了简历分享','Revoked a résumé share'],
  };
  return text[item.action][locale==='zh'?0:1];
}

export function FilterMenu({title,value,onChange,options,disabled=false}:{title:string;value:string;onChange:(value:string)=>void;options:readonly (readonly [string,string])[];disabled?:boolean}){
  return <div className="history-filter-menu">
    <span>{title}</span>
    <MediaMenu label={options.find(([key])=>key===value)?.[1]??title} accessibleLabel={title} disabled={disabled}>
      {options.map(([key,text])=><button type="button" className="media-button" key={key}
        aria-pressed={key===value} disabled={disabled} onClick={()=>onChange(key)}>{text}</button>)}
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
  const values=(example?options:result?.items??[]).filter(version=>version.id!==detail.version.id&&
    version.kind===detail.version.kind&&(version.kind==='named'||version.section===detail.version.section));
  if(selected&&selected.id===comparison&&!values.some(version=>version.id===selected.id))values.push(selected);
  return <>
    <FilterMenu title={t('比较对象','Compare with')} value={comparison} onChange={id=>{
      setSelected(values.find(version=>version.id===id));
      onCompare(id);
    }} options={[
      ['',t('选择比较对象','Choose a version')],
      ...(detail.current?[['current',example?t('当前示例内容','Current sample'):t('当前已保存栏目','Current saved section')] as const]:[]),
      ...values.map(version=>[version.id,versionName(version,locale)] as const),
    ]}/>
    {!example&&<div className="history-pagination">
      {page&&<button className="dashboard-action" onClick={()=>setPage(null)}>{t('最初候选','First choices')}</button>}
      {result?.next&&<button className="dashboard-action" onClick={()=>setPage(result.next)}>{t('更多较早版本','Older versions')}</button>}
      {state&&'error' in state&&<span className="history-note" role="status">{state.error==='loading'?
        t('正在读取比较对象…','Loading comparison choices…'):
        t('无法读取更多比较对象。','More comparisons could not be loaded.')}</span>}
    </div>}
  </>;
}

export function Comparison({before,after,sources,activity=false}:{before:Content;after:Content;sources:readonly [string,string];activity?:boolean}){
  const {locale}=useUiLocale();
  const t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const sides=activity?[t('修改前','Before'),t('修改后','After')]:sources;
  // The S4.10 display puts record field changes before project methods.
  const methodOrder=(group?:string)=>Number(group?.startsWith('methods:')??false);
  const changes=compareHistory(before,after).sort((left,right)=>methodOrder(left.group)-methodOrder(right.group));
  return <div className="history-comparison">
    <div className="history-comparison-sources">{sources.map((source,index)=><p key={index}>
      {activity&&<span>{sides[index]}</span>}<strong>{source}</strong>
    </p>)}</div>
    {!changes.length?<p>{t('这两个来源没有差异。','There are no changes between these sources.')}</p>:<ol className="history-list history-changes">
      {changes.map((change,index)=>{
        const rowTitle=change.entryTitle?.find(field=>field.locale===locale)?.value??change.entryTitle?.[0]?.value;
        return <li key={index}><div>
          <strong>{label(change.kind,locale)}{change.field?' · '+label(change.field,locale):''}</strong>
          {change.locale&&<span lang={change.locale}>{change.locale==='zh'?'中文':'English'}</span>}
          {change.group&&<span>{label(change.group,locale)}{rowTitle?' · '+rowTitle.slice(0,120):''}</span>}
        </div><div className="history-difference">
          {[before,after].map((content,side)=>{
            const file=change.kind==='file'?content.files.find(entry=>entry.slot===change.field):undefined;
            return <section aria-label={sides[side]} key={side}>
              <span className="history-side-marker" aria-hidden="true">{sides[side]}</span>
              {file?<HistoryFile key={file.version} file={file}/>:
                <LongValue value={side===0?change.before:change.after}/>}
            </section>;
          })}
        </div></li>;
      })}
    </ol>}
  </div>;
}

const PrivateHistoryView=createContext<'versions'|'section-timeline'|'hidden'>('versions');
export const usePrivateHistoryView=()=>useContext(PrivateHistoryView);
const OpenPrivateVersions=createContext<(()=>void)|null>(null);
export const useOpenPrivateVersions=()=>useContext(OpenPrivateVersions);

type HistoryWorkspaceProps={siteVersions?:boolean;source:Source;scope:string;publishing?:boolean;publicationTab?:HistoryTab;privateVersions?:ReactNode;privateFileVersions?:ReactNode;publicationLinks?:ReactNode};
export function HistoryWorkspace(props:HistoryWorkspaceProps){
  return <ScopedHistory key={JSON.stringify([props.scope,props.source,props.publishing,props.publicationTab])} {...props}/>;
}

function ScopedHistory({source,scope,publishing=false,publicationTab,siteVersions=false,privateVersions,privateFileVersions,publicationLinks}:HistoryWorkspaceProps){
  const {locale}=useUiLocale();
  const t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const router=useRouter();
  const publicationOnly=!!publicationTab;
  const defaults=publicationOnly?{...emptyFilters,section:'publication'}:emptyFilters;
  const [selectedTab,setTab]=useState<Tab>('activity');
  const tab=publicationTab??selectedTab;
  const usePrivateVersions=!publicationOnly&&privateVersions!=null;
  const legacyTab=tab==='activity'||!usePrivateVersions;
  const [filters,setFilters]=useState(defaults), [applied,setApplied]=useState(defaults);
  const [dateFilter,setDateFilter]=useState<DateFilter>('all');
  const [versionView,setVersionView]=useState<'content'|'compare'|'restore'>('content');
  const [restoreReturn,setRestoreReturn]=useState<'content'|'compare'>('content');
  const [relatedVersion,setRelatedVersion]=useState<Version>();
  const relatedButton=useRef<HTMLButtonElement>(null);
  const [cursors,setCursors]=useState<readonly string[]>([]);
  const cursor=cursors.at(-1);
  const [pageReset,setPageReset]=useState(false);
  const [epoch,refresh]=useState(0);
  const [accessEnded,setAccessEnded]=useState<'denied'|'unopened'>();
  const accountEnded=!!accessEnded;
  const namedEnabled=!usePrivateVersions&&siteVersions&&source==='account'&&!publicationOnly&&!accountEnded;
  const named=useSiteVersionHistory(namedEnabled&&tab==='versions',scope);
  const namedRows=named.items.filter(item=>!applied.section&&
    (!applied.from||beijingDay(item.createdAt)>=applied.from)&&(!applied.through||beijingDay(item.createdAt)<=applied.through)&&
    item.name.toLowerCase().includes(applied.search.trim().toLowerCase()));
  const [modal,setModal]=useState<{kind:'activity';item:Activity}|{kind:'version';id:string}|{kind:'create'}|{kind:'create-named'}|{kind:'named';id:string;name:string}>();
  const [comparison,setComparison]=useState<string>('');
  const [restoreNotice,setRestoreNotice]=useState(false);
  const [versionsCreated,setVersionsCreated]=useState<VersionDetail[]>([]);
  const [name,setName]=useState(''),[note,setNote]=useState('');
  const tabsId=useId();
  const tabs={activity:useRef<HTMLButtonElement>(null),versions:useRef<HTMLButtonElement>(null)};
  const activeTabRef=tabs[tab];
  useLayoutEffect(()=>{
    if(!publicationTab)return;
    const focus=requestAnimationFrame(()=>activeTabRef.current?.focus({preventScroll:true}));
    return ()=>cancelAnimationFrame(focus);
  },[publicationTab,activeTabRef]);
  const endAccess=useCallback((reason:'denied'|'unopened')=>{
    setAccessEnded(reason);setCursors([]);setPageReset(false);
    setModal(undefined);setRelatedVersion(undefined);setComparison('');
    setVersionsCreated([]);setName('');setNote('');
  },[]);
  useEffect(()=>watchAccountSession(()=>endAccess('denied'),true),[endAccess]);
  useEffect(()=>{
    if(tab==='versions'&&relatedVersion&&!modal&&!accountEnded)relatedButton.current?.focus();
  },[tab,relatedVersion,modal,accountEnded]);
  const query=new URLSearchParams(Object.entries({...applied,...historyUtcEnvelope(applied)}).filter(([,value])=>value));
  if(cursor)query.set('cursor',cursor);
  const mode=accountEnded||publicationOnly&&source==='account'&&!publishing||usePrivateVersions&&source==='example'?'unopened':source;
  const remote=mode==='account';
  const privateView=tab==='versions'?'versions':mode==='unopened'&&!accountEnded?'section-timeline':'hidden';
  const listing=useHistoryRequest<HistoryPage<Activity|Version>>(scope,remote&&legacyTab?'/'+tab+'?'+query:null,epoch,failure=>{
    if(failure==='denied'||failure==='unopened')endAccess(failure);
    if(failure==='invalid-page'){setCursors([]);setPageReset(true);}
  });
  const onDetailFailure=(failure:HistoryFailure)=>{if(failure==='denied')endAccess(failure);};
  const activity=modal?.kind==='activity'?modal.item:null;
  const activityRevision=activity?activityRevisionId(activity,mode==='example'):null;
  const selected=modal?.kind==='version'?modal.id:activityRevision;
  const detailRead=useHistoryRequest<VersionDetail>(scope,remote&&selected?'/version/'+selected:null,epoch,onDetailFailure);
  const compareRead=useHistoryRequest<VersionDetail>(scope,remote&&comparison&&comparison!=='current'?'/version/'+comparison:null,epoch,onDetailFailure);
  const examples=publicationOnly?publicationExampleDetails:[...versionsCreated,...exampleDetails];
  const detail=remote?(detailRead&&'result' in detailRead?detailRead.result:undefined):examples.find(entry=>entry.version.id===selected);
  const matchingActivityDetail=activity&&detail?.version.id===activityRevision&&detail?.version.section===activity.section&&
    (activity.section==='publication'||detail.version.number===activity.revision)?detail:undefined;
  const activityBefore=mode==='example'&&!publicationOnly&&activity&&matchingActivityDetail?exampleActivityBefore(activity):undefined;
  const compared=remote?(compareRead&&'result' in compareRead?compareRead.result:undefined):examples.find(entry=>entry.version.id===comparison);
  const endDate=applied.through, startDate=applied.from;
  const term=applied.search.trim().toLowerCase();
  const filteredExamples=(tab==='activity'?(publicationOnly?publicationExampleActivities:exampleActivities):examples.filter(entry=>entry.version.kind===(publicationOnly?'published':'revision')).map(entry=>entry.version)).filter(item=>{
    const date=beijingDay(item.at);
    if((startDate&&date<startDate)||(endDate&&date>endDate)||(applied.section&&item.section!==applied.section))return false;
    if('action' in item)return (!applied.action||item.action===applied.action)&&
      [activityTitle(item,locale),label(item.action,locale),label(item.section,locale),item.slot&&slotLabel(item.slot,locale)].some(value=>value?.toLowerCase().includes(term));
    return versionName(item,locale).toLowerCase().includes(term);
  });
  const offset=cursor?Number(cursor):0;
  const examplesPage=filteredExamples.slice(offset,offset+pageSize);
  const data=mode==='example'?{items:examplesPage,next:offset+pageSize<filteredExamples.length?String(offset+pageSize):null}:
    listing&&'result' in listing?listing.result:undefined;
  const state=accessEnded??(mode==='unopened'?'unopened':mode==='example'||data?null:
    listing&&'error' in listing?listing.error:'loading');
  const statuses={
    loading:t('正在读取历史记录…','Loading history…'),
    denied:t('当前会话没有权限读取历史记录。','This session cannot access the history.'),
    unopened:publicationOnly?t('本站的发布历史尚未开放。','Publication history is not enabled for this site.'):t('本站历史业务暂未开放。','Site history is currently unavailable for this workspace.'),
    unavailable:t('历史记录服务暂不可用。','The history service is temporarily unavailable.'),
    failed:t('未能读取历史记录。','History could not be loaded.'),
    'invalid-page':t('此分页位置已失效。','This history page is no longer available.'),
  };
  function resetFilters(){
    setFilters(defaults);setApplied(defaults);setCursors([]);setPageReset(false);setDateFilter('all');setRelatedVersion(undefined);
  }
  function switchTab(next:Tab){
    if(next===tab)return;
    if(publicationOnly)router.push(publicationHistoryHref(next));
    else {setTab(next);resetFilters();}
  }
  function close(){
    setModal(undefined);setComparison('');setRestoreNotice(false);
  }
  function openVersion(id:string){
    setVersionView('content');setComparison('');setRestoreNotice(false);
    setModal({kind:'version',id});
  }
  function goToVersion(version:Version){
    if(publicationOnly){openVersion(version.id);return;}
    close();switchTab('versions');setRelatedVersion(version);
  }
  function describe(version:Version){
    return versionName(version,locale)+' · '+dateTime(version.at,locale)+' '+beijingZoneLabel(locale);
  }
  const setFilter=(key:keyof Filters,value:string)=>setFilters(current=>({...current,[key]:value}));
  const dateConflict=dateFilter==='custom'&&!!filters.from&&!!filters.through&&filters.from>filters.through;
  const items=accountEnded?[]:(data?.items??[]).filter(item=>inBeijingDateRange(item.at,applied)&&(!publicationOnly||item.section==='publication'&&('action' in item?publicationActions.some(action=>action===item.action):item.kind==='published')));
  const important=mode==='example'&&!publicationOnly?examples.filter(entry=>entry.version.kind==='named').map(entry=>entry.version):
    items.filter((item):item is Version=>!('action' in item)&&item.kind==='published');
  if(relatedVersion?.kind==='published'&&!important.some(version=>version.id===relatedVersion.id)&&(!state||state==='loading'))
    important.unshift(relatedVersion);
  const revisions=items.filter((item):item is Version=>!('action' in item)&&item.kind==='revision');
  const versionRows=relatedVersion?.kind==='revision'&&!revisions.some(version=>version.id===relatedVersion.id)
    &&(!state||state==='loading')?[relatedVersion,...revisions]:revisions;
  return <HistorySamples.Provider value={mode==='example'}><section className="history-workspace">
    <h1>{t('历史记录','History')}</h1>
    {!publicationOnly&&publicationLinks}
    {publicationOnly&&<div className="history-publication-scope">
      <p>{t('仅显示网站发布相关记录','Showing website publications only')}</p>
      <WorkspaceLink href="/dashboard/history" className="dashboard-action dashboard-action-text">{t('全部历史记录','All history')}</WorkspaceLink>
    </div>}
    <div className="history-tabs" role="tablist" aria-label={t('历史记录类型','History type')}>
      {(['activity','versions'] as const).map(value=><button key={value} type="button" role="tab" ref={tabs[value]}
        id={tabsId+value} aria-selected={tab===value} aria-controls={tabsId+'panel'} tabIndex={tab===value?0:-1}
        onClick={()=>switchTab(value)} onKeyDown={event=>{
          const next=event.key==='Home'?'activity':event.key==='End'?'versions':
            ['ArrowLeft','ArrowRight'].includes(event.key)?value==='activity'?'versions':'activity':null;
          if(next){event.preventDefault();switchTab(next);if(!publicationOnly)tabs[next].current?.focus();}
        }}>{value==='activity'?t('修改记录','Change log'):t('版本历史','Version history')}</button>)}
    </div>
    <section role="tabpanel" id={tabsId+'panel'} aria-labelledby={tabsId+tab}>
      {mode==='example'&&<p className="history-note">{publicationOnly?t('示例发布历史 · 以下记录用于演示，与账号操作无关。','Sample publication history · These examples are separate from your account activity.'):t('示例数据 · 当前工作区可体验界面。真实历史服务尚未开放。','Sample data · Explore the interface in this workspace. Live history is currently closed.')}</p>}
      {legacyTab&&mode!=='unopened'&&<form className="history-filters" onSubmit={event=>{
        event.preventDefault();if(dateConflict)return;
        setApplied({...filters,...historyDateRange(dateFilter,{from:filters.from,through:filters.through}),search:filters.search.trim()});
        setCursors([]);setPageReset(false);setRelatedVersion(undefined);
      }}>
        <label className="history-search">{t('搜索','Search')}
          <span><svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6">
            <circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/>
          </svg><input type="search" maxLength={80} placeholder={t('搜索历史记录','Search history')} value={filters.search}
            onChange={event=>setFilter('search',event.target.value)}/></span>
        </label>
        {!publicationOnly&&<FilterMenu title={t('栏目','Section')} value={filters.section} onChange={value=>setFilter('section',value)}
          options={[[ '',t('全部栏目','All sections')],...sections.filter(section=>publishing||section!=='publication').map(section=>[section,label(section,locale)] as const)]}/>}
        {tab==='activity'&&<FilterMenu title={t('操作','Action')} value={filters.action} onChange={value=>setFilter('action',value)}
          options={[[ '',t('全部操作','All actions')],...(publicationOnly?publicationActions:actions.filter(action=>publishing||!['update-publication','republish'].includes(action))).map(action=>[action,label(action,locale)] as const)]}/>}
        <FilterMenu title={t('日期 (北京时间)','Date (Beijing time)')} value={dateFilter} onChange={value=>setDateFilter(value as DateFilter)}
          options={[['all',t('全部日期','All dates')],['week',t('最近 7 天','Last 7 days')],['month',t('最近 30 天','Last 30 days')],
            ['custom',t('自定义日期','Custom range')]]}/>
        {dateFilter==='custom'&&<fieldset className="history-date-range">
          <legend className="dashboard-visually-hidden">{t('自定义日期范围 (北京时间)','Custom date range (Beijing time)')}</legend>
          <label className="history-date">{t('起始日期 (北京时间)','From (Beijing time)')}
            <input type="date" value={filters.from} onChange={event=>setFilter('from',event.target.value)}/>
          </label>
          <span aria-hidden="true">–</span>
          <label className="history-date">{t('结束日期 (北京时间)','Through (Beijing time)')}
            <input type="date" value={filters.through} onChange={event=>setFilter('through',event.target.value)}/>
          </label>
        </fieldset>}
        <div className="history-filter-actions">
          <button type="submit" className="dashboard-action dashboard-action-primary" disabled={dateConflict}>{t('应用筛选','Apply filters')}</button>
          <button type="button" className="dashboard-action" onClick={resetFilters}>{t('重置','Reset')}</button>
        </div>
      </form>}
      {dateConflict&&<p role="alert">{t('结束日期必须晚于或等于起始日期。','Choose an end date on or after the start date.')}</p>}
      {tab==='versions'&&!usePrivateVersions&&mode!=='unopened'&&<>
        <section className="history-version-group" aria-label={t('重要版本','Important versions')}>
          <div className="history-version-heading"><h2>{publicationOnly?t('已发布快照','Published snapshots'):t('重要版本','Important versions')}</h2>
            {(mode==='example'&&!publicationOnly||namedEnabled)&&<button className="dashboard-action dashboard-action-secondary" onClick={event=>{
              event.currentTarget.focus();setName('');setNote('');named.clearMessage();setModal({kind:namedEnabled?'create-named':'create'});
            }}>{namedEnabled?t('创建整站版本','Create site version'):t('创建示例版本','Create sample version')}</button>}
          </div>
          <p className="history-note">{publicationOnly?t('快照仅供内部查看。访客可见内容限于中英文姓名及个人简介。','Snapshots are for internal review. Visitors can see the name and introduction in Chinese and English.'):
            mode==='example'?
            t('整站示例 · 包含示例栏目和文件。真实整站版本尚未开放。','Site samples contain sample sections and files. Live site snapshots are unavailable.'):
            namedEnabled?t('整站版本保存已确认的私人草稿及其文件引用。','Site versions capture the confirmed private draft and its file references.'):
            publishing?t('记录已发布的不可变快照。','View immutable publication snapshots.'):
              t('整站版本尚未开放。','Site snapshots are unavailable.')}</p>
          {publicationOnly&&!state&&!important.length&&<p className="history-status">{t('暂无已发布快照。','No published snapshots.')}</p>}
          {namedEnabled&&named.pending&&<p className="history-note" role="status">
            {t('整站操作待核对。','The site version operation is unconfirmed.')}
            <button type="button" className="dashboard-action" disabled={named.phase==='saving'} onClick={()=>void named.check()}>
              {t('核对原操作','Check original operation')}
            </button>
          </p>}
          {namedEnabled&&!!namedRows.length&&<ol className="history-list history-important">{namedRows.map(version=><li key={version.id}>
            <button className="history-row" onClick={event=>{
              event.currentTarget.focus();named.clearMessage();setModal({kind:'named',id:version.id,name:version.name});
            }}>
              <span className="history-row-icon"><ActionIcon/></span>
              <span className="history-row-copy"><strong>{version.name}</strong><span className="history-note">{t('整站版本','Site version')}</span></span>
              <time dateTime={version.createdAt}>{dateTime(version.createdAt,locale)} {beijingZoneLabel(locale)}</time>
              <span className="history-row-cta">{t('查看版本','View version')}</span>
            </button>
          </li>)}</ol>}
          {namedEnabled&&named.next&&<button className="dashboard-action" onClick={()=>void named.older()}>
            {t('较早整站版本','Older site versions')}
          </button>}
          {!!important.length&&<ol className="history-list history-important">{important.map(version=><li key={version.id}>
            <button className="history-row" ref={relatedVersion?.id===version.id?relatedButton:undefined}
              data-related={relatedVersion?.id===version.id?'':undefined}
              onClick={event=>{event.currentTarget.focus();openVersion(version.id);}}>
              <span className="history-row-icon"><ActionIcon/></span>
              <span className="history-row-copy"><strong>{versionName(version,locale)}</strong>
                <span className="history-note">{version.kind==='published'?t('已发布快照','Published snapshot'):t('整站示例','Site sample')}</span></span>
              <time dateTime={version.at}>{dateTime(version.at,locale)} {beijingZoneLabel(locale)}</time>
              <span className="history-row-cta">{t('查看版本','View version')}</span>
            </button>
          </li>)}</ol>}
        </section>
        {!publicationOnly&&<section className="history-version-group" aria-label={t('栏目保存历史','Section save history')}>
          <h2>{t('栏目保存历史','Section save history')}</h2>
          {!state&&!versionRows.length&&<p className="history-status">{t('暂无符合条件的保存版本。','No matching saved versions.')}</p>}
          {!!versionRows.length&&<ol className="history-list history-versions">{versionRows.map(version=><li key={version.id}>
            <button className="history-row" ref={relatedVersion?.id===version.id?relatedButton:undefined}
              data-related={relatedVersion?.id===version.id?'':undefined}
              onClick={event=>{event.currentTarget.focus();openVersion(version.id);}}>
              <span className="history-row-icon"><ActionIcon/></span>
              <span className="history-row-copy"><strong>{versionName(version,locale)}</strong>
                {relatedVersion?.id===version.id&&<span className="history-note">{t('来自修改记录','Linked from change log')}</span>}</span>
              <time dateTime={version.at}>{dateTime(version.at,locale)} {beijingZoneLabel(locale)}</time>
              <span className="history-row-cta">{t('查看版本','View version')}</span>
            </button>
          </li>)}</ol>}
        </section>}
      </>}
      {usePrivateVersions&&<div className="history-private-versions" hidden={privateView==='hidden'}>
        <PrivateHistoryView.Provider value={privateView}><OpenPrivateVersions.Provider value={()=>switchTab('versions')}>{privateVersions}</OpenPrivateVersions.Provider></PrivateHistoryView.Provider>
      </div>}
      {tab==='versions'&&!publicationOnly&&!accountEnded&&privateFileVersions}
      {legacyTab&&state&&!(usePrivateVersions&&privateView==='section-timeline')&&<p role="status" className="history-status">{statuses[state]}{['failed','unavailable'].includes(state)&&
        <button className="dashboard-action" onClick={()=>refresh(epoch+1)}>{t('重试','Retry')}</button>}</p>}
      {legacyTab&&privateView!=='section-timeline'&&tab==='activity'&&!state&&!items.length&&<p className="history-status">{data?.next?t('本页暂无符合北京时间范围的记录，可查看下一页。','No matches on this page in the Beijing date range. Continue to the next page.'):publicationOnly?t('暂无符合条件的发布记录。','No matching publication activity.'):t('暂无符合条件的修改。','No matching changes.')}</p>}
      {tab==='activity'&&!!items.length&&<ol className="history-list history-timeline">
        {items.map((item,index)=>{
          if(!('action' in item))return null;
          const newDay=index===0||beijingDay(item.at)!==beijingDay(items[index-1].at);
          const description=item.section==='publication'?t('发布修订 ','Publication revision ')+item.revision:item.slot?t('文件引用变更','File reference changed'):
            item.revision!==undefined?t('第 '+item.revision+' 次保存','Save '+item.revision):label(item.section,locale);
          return <li key={item.id}>
            {newDay&&<h3 className="history-day">{dayLabel(item.at,locale)}</h3>}
            <button className="history-row" data-history-id={item.id} onClick={event=>{event.currentTarget.focus();setModal({kind:'activity',item});}}>
              <span className="history-row-icon"><ActionIcon action={item.action}/></span>
              <span className="history-row-copy"><strong>{activityTitle(item,locale)}</strong>
                <span className="history-note">{description}</span>
              </span>
              <time dateTime={item.at} title={dateTime(item.at,locale)+' '+beijingZoneLabel(locale)}>{clockTime(item.at,locale)}</time>
              <span className="history-row-cta">{t('详情','Details')}</span>
            </button>
          </li>;
        })}
      </ol>}
      {pageReset&&<p className="history-note" role="status">{t('分页位置已失效，已返回第一页。','The previous page position expired. Returned to page one.')}</p>}
      {legacyTab&&!accountEnded&&(data||cursor)&&<nav className="history-pagination" aria-label={t('历史分页','History pagination')}>
        <button type="button" className="dashboard-action" disabled={!cursor}
          onClick={()=>{setPageReset(false);setCursors(cursors.slice(0,-1));}}>{t('上一页','Previous page')}</button>
        <span role="status">{t('第 '+(cursors.length+1)+' 页','Page '+(cursors.length+1))}</span>
        <button type="button" className="dashboard-action" disabled={!data?.next||cursors.includes(data.next)}
          onClick={()=>{if(data?.next&&!cursors.includes(data.next)){setPageReset(false);setCursors([...cursors,data.next]);}}}>{t('下一页','Next page')}</button>
        {cursors.length>1&&<button type="button" className="dashboard-action dashboard-action-text"
          onClick={()=>{setPageReset(false);setCursors([]);}}>{t('回到第一页','First page')}</button>}
      </nav>}
    </section>
    {!accountEnded&&modal&&<HistoryDialog close={close}
      view={modal.kind==='activity'?modal.item.id:modal.kind==='version'?modal.id+':'+versionView:
        modal.kind==='named'?modal.id:modal.kind}
      title={activity?activityTitle(activity,locale):
        modal.kind==='version'?(versionView==='restore'?t('确认示例恢复','Confirm sample restore'):
          detail?versionName(detail.version,locale):t('查看历史版本','View history version')):
          modal.kind==='named'?modal.name:modal.kind==='create-named'?t('创建整站版本','Create site version'):
            t('创建示例版本','Create sample version')}>
      {activity&&<HistoryActivityLayout time={dateTime(activity.at,locale)+' '+beijingZoneLabel(locale)}
        result={mode==='example'?t('示例修改','Sample change'):t('已提交','Committed')}
        action={matchingActivityDetail&&<button className="dashboard-action dashboard-action-secondary" onClick={()=>goToVersion(matchingActivityDetail.version)}>
          {publicationOnly?t('查看相关发布快照','View related publication snapshot'):t('前往相关版本','Go to related version')}
        </button>}>
        {matchingActivityDetail?
          activityBefore?<><h3>{t('本次变化','Changes in this activity')}</h3>
            <Comparison before={activityBefore.content} after={matchingActivityDetail.content}
              sources={[versionName(activityBefore.version,locale),versionName(matchingActivityDetail.version,locale)]} activity/>
          </>:<><h3>{activity.section==='publication'?t('关联发布快照','Related published snapshot'):t('相关修订','Related revision')}</h3>
            {activity.section!=='publication'&&<p className="history-note">{t('无法确认本次操作的前一修订，以下为已知的相关修订。','The preceding revision for this activity could not be verified. The related revision is shown below.')}</p>}
            <ContentView content={matchingActivityDetail.content}/>
          </>:
          <p className="history-note" role="status">{!activityRevision?
            t('此活动没有可查看的关联修订。','This activity has no related revision to view.'):
            detailRead&&'error' in detailRead?statuses[detailRead.error]:
              remote&&!detail?statuses.loading:t('关联修订不可用。','The related revision is unavailable.')}</p>}
      </HistoryActivityLayout>}
      {modal.kind==='version'&&<>
        {!detail&&<p role="status">{detailRead&&'error' in detailRead?statuses[detailRead.error]:statuses.loading}</p>}
        {detail&&<>
          {versionView!=='restore'&&<HistoryVersionToolbar
            meta={(detail.version.kind==='named'?t('整站示例','Site sample')+' · ':'')+dateTime(detail.version.at,locale)+' '+beijingZoneLabel(locale)}
            note={detail.version.note} compare={versionView==='compare'}
            onContent={()=>{setVersionView('content');setComparison('');}} onCompare={()=>setVersionView('compare')}
            restore={mode==='example'&&!publicationOnly&&<button className="dashboard-action" onClick={()=>{
              setRestoreReturn(versionView);setVersionView('restore');setRestoreNotice(false);
            }}>{t('恢复示例','Restore sample')}</button>}/>}
          {versionView==='restore'&&<HistoryRestoreLayout subject={describe(detail.version)}
            beforeNotice={!!detail.content.files.length&&<ul>{detail.content.files.map(file=><li key={file.slot}>{slotLabel(file.slot,locale)} · {file.name}</li>)}</ul>}
            notice={readWorkspaceSnapshot(scope)?.dirtyModules.length?
              t('当前有未保存修改。示例确认不会覆盖这些修改。','You have unsaved edits. The sample confirmation leaves them intact.'):
              t('此操作仅演示恢复确认。','This interaction demonstrates restore confirmation.')}
            impactLabel={t('查看示例恢复影响','View sample restore impact')}
            impact={detail.current&&<Comparison before={detail.current} after={detail.content}
              sources={[t('当前示例内容','Current sample'),describe(detail.version)]}/>}
            cancel={()=>setVersionView(restoreReturn)} confirm={()=>{setVersionView(restoreReturn);setRestoreNotice(true);}}
            confirmLabel={t('确认示例','Confirm sample')}/>}
          {restoreNotice&&<p role="status">{t('示例确认完成。当前草稿与历史记录均保持原样。','Sample confirmed. Your current draft and history are intact.')}</p>}
          {versionView==='content'?<ContentView content={detail.content}/>:versionView==='compare'&&<>
            <div className="history-version-actions">
              <ComparePicker key={detail.version.id} scope={scope} detail={detail} example={mode==='example'} options={examples.map(entry=>entry.version)}
                comparison={comparison} onCompare={setComparison} epoch={epoch}/>
            </div>
            {comparison==='current'&&detail.current&&<Comparison before={detail.content} after={detail.current}
              sources={[describe(detail.version),t(mode==='example'?'当前示例内容':'当前已保存栏目',mode==='example'?'Current sample':'Current saved section')]}/>}
            {comparison&&comparison!=='current'&&(compared&&compared.version.kind===detail.version.kind&&compared.version.section===detail.version.section?
              (()=>{
                const ordered=historicalOrder(detail.version,compared.version);
                const otherFirst=ordered[0].id===compared.version.id;
                return <Comparison before={otherFirst?compared.content:detail.content} after={otherFirst?detail.content:compared.content}
                  sources={[describe(ordered[0]),describe(ordered[1])]}/>;
              })():<p role="status">{compareRead&&'error' in compareRead?statuses[compareRead.error]:statuses.loading}</p>)}
          </>}
        </>}
      </>}
      {modal.kind==='named'&&namedEnabled&&<NamedSiteVersionView key={modal.id} id={modal.id} name={modal.name}
        state={named} hasDirty={()=>Boolean(readWorkspaceSnapshot(scope)?.dirtyModules.length)}/>}
      {modal.kind==='create-named'&&namedEnabled&&<>
        <p>{t('此版本使用已保存的私人草稿。','This version captures the saved private draft.')}</p>
        <form className="history-create" onSubmit={event=>{
          event.preventDefault();
          if(name.trim()&&!named.pending)void named.create(name).then(created=>{if(created)close();});
        }}>
          <label>{t('版本名称','Version name')}<input required maxLength={120} value={name} onChange={event=>setName(event.target.value)}/></label>
          <button className="dashboard-action dashboard-action-primary" disabled={!name.trim()||named.pending||named.phase==='saving'}>
            {t('创建整站版本','Create site version')}
          </button>
        </form>
        <NamedOperationStatus state={named}/>
      </>}
      {modal.kind==='create'&&<>
        <p>{t('示例版本使用示例数据，当前编辑内容不会纳入。','Sample versions use sample data and leave your edits untouched.')}</p>
        <form className="history-create" onSubmit={event=>{
          event.preventDefault();
          if(!name.trim()||mode!=='example')return;
          const base=exampleDetails[0],version={...base.version,id:crypto.randomUUID(),at:new Date().toISOString(),
            name:name.trim(),note:note.trim()||undefined,number:versionsCreated.length+3};
          setVersionsCreated([{...base,version},...versionsCreated]);setCursors([]);setPageReset(false);close();
        }}>
          <label>{t('版本名称','Version name')}<input required maxLength={80} value={name} onChange={event=>setName(event.target.value)}/></label>
          <label>{t('备注','Note')}<textarea maxLength={500} value={note} onChange={event=>setNote(event.target.value)}/></label>
          <button className="dashboard-action dashboard-action-primary" disabled={!name.trim()}>{t('创建示例版本','Create sample version')}</button>
        </form>
      </>}
    </HistoryDialog>}
  </section></HistorySamples.Provider>;
}

function NamedOperationStatus({state}:{state:ReturnType<typeof useSiteVersionHistory>}){
  const {locale}=useUiLocale();
  const t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const message={
    idle:'',saving:t('正在核对结果。','Checking the result.'),unknown:t('操作待核对。','The operation is unconfirmed.'),
    failed:t('无法完成整站操作。','The site operation could not be completed.'),
    conflict:t('已保存草稿版本已变化，请重新读取。','The saved draft changed. Read it again.'),
    created:t('整站版本已创建。','Site version created.'),restored:t('已恢复为私人草稿。','Restored to a private draft.'),
  }[state.phase];
  return <>{message&&<p role="status">{message}</p>}{state.pending&&<button type="button" className="dashboard-action"
    disabled={state.phase==='saving'} onClick={()=>void state.check()}>{t('核对原操作','Check original operation')}</button>}</>;
}

function NamedSiteVersionView({id,name,state,hasDirty}:{id:string;name:string;state:ReturnType<typeof useSiteVersionHistory>;hasDirty:()=>boolean}){
  const {locale}=useUiLocale();
  const t=(zh:string,en:string)=>locale==='zh'?zh:en;
  type Snapshot=NonNullable<Awaited<ReturnType<typeof state.readSnapshot>>>;
  const [saved,setSaved]=useState<Snapshot>(),[current,setCurrent]=useState<Snapshot>(),[comparison,setComparison]=useState('');
  const [other,setOther]=useState<{id:string;value?:Snapshot}>(),[unavailable,setUnavailable]=useState(false),[confirm,setConfirm]=useState(false);
  const read=useEffectEvent((id?:string)=>state.readSnapshot(id));
  const restored=state.phase==='restored';
  useEffect(()=>{
    let active=true;
    void read(id).then(value=>{if(active){setSaved(value);setUnavailable(!value);}});
    return ()=>{active=false;};
  },[id]);
  useEffect(()=>{
    let active=true;
    if(restored){setConfirm(false);setCurrent(undefined);}
    void read().then(value=>{if(active)setCurrent(value);});
    return ()=>{active=false;};
  },[id,restored]);
  useEffect(()=>{
    if(!comparison||comparison==='current')return;
    let active=true;
    void read(comparison).then(value=>{if(active)setOther({id:comparison,value});});
    return ()=>{active=false;};
  },[comparison]);
  if(!saved)return <p role="status">{unavailable?t('整站版本无法读取。','The site version could not be read.'):
    t('正在读取版本。','Loading version.')}</p>;
  const target=comparison==='current'?current:other?.id===comparison?other.value:undefined;
  const counterpart=state.items.find(version=>version.id===comparison)?.name??t('当前已保存草稿','Current saved draft');
  const dirty=hasDirty();
  return <>
    <div className="history-version-actions">
      <FilterMenu title={t('比较对象','Compare with')} value={comparison} onChange={setComparison} options={[
        ['',t('版本内容','Saved content')],
        ...(current?[['current',t('当前已保存草稿','Current saved draft')] as const]:[]),
        ...state.items.filter(version=>version.id!==id).map(version=>[version.id,version.name] as const),
      ]}/>
      <button type="button" className="dashboard-action" disabled={!current||dirty||state.pending} onClick={()=>setConfirm(true)}>
        {t('恢复为私人草稿','Restore to private draft')}
      </button>
    </div>
    {dirty&&<p className="history-note">{t('请保留当前未保存的修改后再恢复。','Keep your unsaved edits before restoring.')}</p>}
    {confirm&&current&&<section className="history-confirm">
      <h3>{t('确认恢复范围','Review restore scope')}</h3>
      <p>{t('恢复会创建新的私人草稿修订。','This restores the site as new private draft revisions.')}</p>
      <div className="history-version-actions">
        <button type="button" className="dashboard-action" onClick={()=>setConfirm(false)}>{t('取消','Cancel')}</button>
        <button type="button" className="dashboard-action dashboard-action-primary" disabled={dirty||state.pending||state.phase==='saving'}
          onClick={()=>{
            if(!hasDirty())void state.restore(id,current.basis);
          }}>{t('确认恢复','Confirm restore')}</button>
      </div>
    </section>}
    <NamedOperationStatus state={state}/>
    {!comparison?<ContentView content={saved.history}/>:target?
      <Comparison before={saved.history} after={target.history} sources={[name,counterpart]}/>:
      <p role="status">{other?.id===comparison?t('比较版本无法读取。','The comparison version could not be read.'):
        t('正在读取比较版本。','Loading the comparison version.')}</p>}
  </>;
}
