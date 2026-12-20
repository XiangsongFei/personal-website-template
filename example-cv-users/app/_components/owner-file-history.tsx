'use client';
import {useEffect,useRef,useState} from 'react';
import {watchAccountSession} from '../../lib/account/session-change.ts';
import {readOwnerFileHistory} from '../../lib/history/owner-file-history-client.ts';
import {ContentView} from './history-workspace';
import {HistorySamples,NamedHistoryFileScope} from './history-file';
import {useUiLocale} from './ui-locale';

type Result=Awaited<ReturnType<typeof readOwnerFileHistory>>;

export function OwnerFileHistory({scope}:{scope:string}){
 const {locale}=useUiLocale(),t=(zh:string,en:string)=>locale==='zh'?zh:en;
 const [open,setOpen]=useState(false);
 const [result,setResult]=useState<Result>();
 const [state,setState]=useState<'loading'|'error'|'closed'>();
 const active=useRef<AbortController|null>(null);
 const ended=useRef(false);
 useEffect(()=>{
   const stop=watchAccountSession(()=>{
     ended.current=true;active.current?.abort();setResult(undefined);setOpen(false);setState('closed');
   },true);
   return ()=>{stop();active.current?.abort();};
 },[]);
 async function read(revision:'latest'|number){
   if(ended.current||active.current)return;
   const request=new AbortController();
   active.current=request;setResult(undefined);setState('loading');
   try{
     const next=await readOwnerFileHistory(revision,scope,request.signal);
     if(!request.signal.aborted){setResult(next);setState(undefined);}
   }catch{if(!request.signal.aborted)setState('error');}
   finally{if(active.current===request)active.current=null;}
 }
 function toggle(){
   if(open){active.current?.abort();active.current=null;setResult(undefined);setState(undefined);setOpen(false);}
   else{setOpen(true);void read('latest');}
 }
 if(state==='closed')return null;
 return <section className="history-version-group" aria-label={t('文件版本历史','File version history')}>
   <div className="history-version-heading"><h2>{t('文件版本历史','File version history')}</h2>
     <button type="button" aria-expanded={open} className="dashboard-action" onClick={toggle}>
       {open?t('收起','Collapse'):t('查看文件版本','View file versions')}</button>
   </div>
   {open&&<>
     <p className="history-note">{t('这里显示每次更改文件引用时保存的版本，不包含整站快照。','These versions record changes to file references, not whole-site snapshots.')}</p>
     {state==='loading'&&<p role="status">{t('正在读取固定版本…','Loading pinned version…')}</p>}
     {state==='error'&&<p role="status">{t('指定版本暂不可读，未读取当前文件。','The requested version is unavailable. No current file was substituted.')}{' '}
       <button type="button" className="dashboard-action" onClick={()=>void read('latest')}>{t('重新打开最新版本','Reopen latest version')}</button></p>}
     {result?.revision===0&&<p role="status">{t('暂无已保存的文件版本。','No saved file versions.')}</p>}
     {result&&result.revision>0&&<>
       <h3>{t('文件引用版本','File reference revision')} {result.revision}</h3>
       {result.content?.files.length?<HistorySamples.Provider value={false}><NamedHistoryFileScope.Provider value={scope}>
         <ContentView key={result.revision} content={result.content}/>
       </NamedHistoryFileScope.Provider></HistorySamples.Provider>:<p>{t('这个版本没有文件引用。','This version has no file references.')}</p>}
       <div className="history-version-actions">
         <button type="button" className="dashboard-action" disabled={result.revision<=1}
           onClick={()=>void read(result.revision-1)}>{t('较早版本','Older version')}</button>
         <button type="button" className="dashboard-action" disabled={result.revision>=result.latest}
           onClick={()=>void read(result.revision+1)}>{t('较新版本','Newer version')}</button>
       </div>
     </>}
   </>}
 </section>;
}
