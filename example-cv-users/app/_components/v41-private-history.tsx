'use client';
import {useEffect,useMemo,useRef,useState} from 'react';
import {watchAccountSession} from '../../lib/account/session-change.ts';
import {readPendingText} from '../../lib/editor/pending-text.ts';
import {textSections} from '../../lib/editor/resume-text.ts';
import {createPrivateTextHistoryClient,type PrivateTextPage,
  type PrivateTextRestoreCommand,type PrivateTextSection}
  from '../../lib/history/v41-client.ts';
import {historyCommand} from '../../lib/history/v41-contract.ts';
import {readWorkspaceSnapshot,resetRestoredWorkspaceBaselines,useWorkspaceSnapshot} from './workspace-draft';
import {Comparison} from './history-workspace';
import {useUiLocale} from './ui-locale';

const sections=['introduction',...textSections] as const;
const labels:Record<PrivateTextSection,[string,string]>={
  introduction:['简介','Introduction'],profile:['个人资料','Profile'],contact:['联系方式','Contact'],
  links:['链接','Links'],'site-text':['站点文本','Site text'],education:['教育','Education'],
  experience:['经历','Experience'],projects:['项目','Projects'],skills:['技能','Skills'],awards:['奖项','Awards']
};
type View=Awaited<ReturnType<ReturnType<typeof createPrivateTextHistoryClient>['compare']>>;
type Notice='loading'|'read-error'|'blocked'|'unknown'|'restored'|'unchanged'|'kept';

export function V41PrivateHistory({scope,siteId}:{scope:string;siteId?:string}){
  const {locale}=useUiLocale();
  const t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const [section,setSection]=useState<PrivateTextSection>('introduction');
  const client=useMemo(()=>siteId?createPrivateTextHistoryClient(scope,siteId,section):undefined,[scope,siteId,section]);
  const [page,setPage]=useState<PrivateTextPage>();
  const [view,setView]=useState<View>();
  const [confirmation,setConfirmation]=useState(false);
  const [notice,setNotice]=useState<Notice>();
  const [pending,setPending]=useState<PrivateTextRestoreCommand>();
  const [closed,setClosed]=useState(false);
  const [busy,setBusy]=useState(false);
  const active=useRef<AbortController|null>(null);
  const snapshot=useWorkspaceSnapshot();
  const pendingKey=siteId?'ecv-v41-history-restore:'+scope+':'+siteId:'';
  const dirty=Boolean(snapshot?.dirtyModules.includes(section));
  function begin(){
    active.current?.abort();
    const request=new AbortController();
    active.current=request;
    return request;
  }
  useEffect(()=>{
    const stop=watchAccountSession(()=>{
      active.current?.abort();setClosed(true);setPage(undefined);setView(undefined);setPending(undefined);
      try{sessionStorage.removeItem(pendingKey);}catch{/* Private content is never persisted by this panel. */}
    },true);
    return ()=>{stop();active.current?.abort();};
  },[pendingKey]);
  useEffect(()=>{
    try{
      const marker=JSON.parse(sessionStorage.getItem(pendingKey)??'null');
      if(!marker)return;
      const checked=historyCommand(marker);
      if(checked.operation==='restore'&&checked.target===siteId){
        const {section}=checked;
        setSection(section);
        setPending({...checked,operation:'restore'});
        setNotice('unknown');
      }
    }catch{/* Do not interpret malformed or unavailable browser storage as a retry instruction. */}
  },[pendingKey,siteId]);

  async function list(before:number|null=null){
    if(!client||closed||active.current||pending)return;
    const q=begin();setBusy(true);setNotice('loading');setView(undefined);setConfirmation(false);
    try{const data=await client.list(before,q.signal);if(!q.signal.aborted){setPage(data);setNotice(undefined);}}
    catch{if(!q.signal.aborted){setPage(undefined);setNotice('read-error');}}
    finally{if(active.current===q)active.current=null;if(!q.signal.aborted)setBusy(false);}
  }
  async function compare(revision:number,reconcile=false){
    if(!client||closed||active.current||
      (reconcile?pending?.source_revision!==revision:!!pending))return;
    const q=begin();setBusy(true);setNotice('loading');setView(undefined);setConfirmation(false);
    try{const data=await client.compare(revision,q.signal);if(!q.signal.aborted){setView(data);setNotice(reconcile?'unknown':undefined);}}
    catch{if(!q.signal.aborted)setNotice('read-error');}
    finally{if(active.current===q)active.current=null;if(!q.signal.aborted)setBusy(false);}
  }
  function keepCurrentDraft(){
    if(closed||active.current||!pending||view?.raw.revision!==pending.source_revision)return;
    // A read-back plus an explicit choice abandons recovery; it does not prove
    // whether the original write committed, and it performs no write itself.
    try{sessionStorage.removeItem(pendingKey);}catch{setNotice('unknown');return;}
    setPending(undefined);setView(undefined);setPage(undefined);setNotice('kept');
    resetRestoredWorkspaceBaselines(scope);
  }
  async function restore(retry=false){
    if(!client||closed||active.current)return;
    if(!retry&&!confirmation||retry&&!pending||!retry&&!view)return;
    let command:PrivateTextRestoreCommand;
    // Never overwrite a browser-local edit or an outstanding original save.
    try{
      if(readWorkspaceSnapshot(scope)?.dirtyModules.includes(section)||readPendingText(localStorage,scope,section)){
        setNotice('blocked');return;
      }
      command=retry?pending!:client.prepareRestore(view!.raw);
      sessionStorage.setItem(pendingKey,JSON.stringify(command));
    }catch{setNotice('blocked');return;}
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
  return <section className="history-workspace">
    <h1>{t('历史记录','History')}</h1>
    {closed||!siteId?<p role="status">{t('当前没有已核实的私人工作区。','No verified private workspace is available.')}</p>:<>
      <p className="history-note">{t('仅显示本账户保存的栏目文字，不包含公开版本和文件。','Your saved section text only. Published versions and files are not included.')}</p>
      <label>{t('栏目','Section')} <select value={section} disabled={busy||!!pending} onChange={event=>{
        setSection(event.target.value as PrivateTextSection);setPage(undefined);setView(undefined);setNotice(undefined);setConfirmation(false);
      }}>{sections.map(value=><option key={value} value={value}>{labels[value][locale==='zh'?0:1]}</option>)}</select></label>
      <button className="dashboard-action" type="button" disabled={busy||!!pending} onClick={()=>void list()}>
        {t('读取版本','Load revisions')}
      </button>
      {page&&<ol className="history-list">{page.items.map(row=><li key={row.revision}>
        <button className="dashboard-action" type="button" disabled={busy||!!pending} onClick={()=>void compare(row.revision)}>
          {t('版本 ','Revision ')}{row.revision} · <time dateTime={row.savedAt}>{new Date(row.savedAt).toLocaleString(locale)}</time>
        </button>
      </li>)}</ol>}
      {page&&!page.items.length&&<p>{t('此栏目尚无保存版本。','No saved revisions for this section.')}</p>}
      {!!page?.next&&<button className="dashboard-action" type="button" disabled={busy||!!pending}
        onClick={()=>void list(page.next)}>{t('更早版本','Older revisions')}</button>}
      {view&&<section aria-label={t('恢复前对比','Pre-restore comparison')}>
        <Comparison before={view.current} after={view.historical} sources={[
          t('当前私人草稿 ','Current private draft ')+view.raw.currentRevision,t('所选版本 ','Selected revision ')+view.raw.revision
        ]}/>
        {view.raw.revision<view.raw.currentRevision&&!confirmation&&!pending&&
          <button className="dashboard-action" type="button" disabled={busy||dirty}
            onClick={()=>setConfirmation(true)}>{t('恢复为私人草稿…','Restore to private draft…')}</button>}
        {confirmation&&!pending&&<section className="history-confirm">
          <p>{t('只恢复此栏目，并保留已有历史。不会发布。','Restore this section only. Its history stays intact and nothing is published.')}</p>
          <button className="dashboard-action dashboard-action-primary" type="button" disabled={busy||dirty}
            onClick={()=>void restore()}>{t('确认恢复','Confirm restore')}</button>
          <button className="dashboard-action" type="button" disabled={busy} onClick={()=>setConfirmation(false)}>
            {t('取消','Cancel')}
          </button>
        </section>}
      </section>}
      {pending&&<>
        <button className="dashboard-action" type="button" disabled={busy||dirty} onClick={()=>void restore(true)}>
          {t('复核原恢复请求','Check original restore request')}
        </button>
        <button className="dashboard-action" type="button" disabled={busy} onClick={()=>{
          if(pending.source_revision!==null)void compare(pending.source_revision,true);
        }}>
          {t('只读比对当前草稿','Compare current draft without writing')}
        </button>
        {view?.raw.revision===pending.source_revision&&
          <button className="dashboard-action" type="button" disabled={busy} onClick={keepCurrentDraft}>
            {t('结束核对，保留当前草稿','End review and keep current draft')}
          </button>}
      </>}
      {notice&&<p role="status">{status[notice][locale==='zh'?0:1]}</p>}
    </>}
  </section>;
}
