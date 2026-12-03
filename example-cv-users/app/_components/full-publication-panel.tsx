'use client';

import {useEffect,useRef,useState} from 'react';
import {watchAccountSession} from '../../lib/account/session-change';
import {uuid} from '../../lib/business/protocol.mjs';
import {requestDraftMetadata} from '../../lib/editor/draft-metadata-client';
import {forgetFullPublication,fullPublicationMarker,fullPublicationState,j6OwnerPath,type FullPublicationCommand,type FullPublicationStatus} from '../../lib/publication/j6-release-contract';
import {PublicationDetails} from './publication-details';
import {PublicationReview} from './publication-review';
import {useSiteVersionHistory} from './use-site-version-history';
import {useUiLocale} from './ui-locale';
import {readFullPublication} from './use-publication-candidate';

function stored(scope:string):FullPublicationCommand|undefined{
  try{
    const value=JSON.parse(sessionStorage.getItem(fullPublicationMarker(scope))??'null') as FullPublicationCommand|null;
    if(value&&uuid(value.siteId)&&uuid(value.requestId)&&Number.isSafeInteger(value.publicationRevision)&&value.publicationRevision>=0&&
      (value.action==='publish'?uuid(value.sourceVersionId):value.action==='withdraw'&&value.sourceVersionId===null))return value;
  }catch{/* A malformed or unavailable browser record cannot authorize a write. */}
}

export function FullPublicationPanel({scope,dirty}:{scope:string;dirty:boolean}){
  const {locale}=useUiLocale();
  const text=(zh:string,en:string)=>locale==='zh'?zh:en;
  const versions=useSiteVersionHistory(true,scope);
  const [state,setState]=useState<FullPublicationStatus>();
  const [selection,select]=useState('');
  const [intent,setIntent]=useState<FullPublicationCommand>();
  const [pending,setPending]=useState<FullPublicationCommand>();
  const [confirmed,confirm]=useState(false);
  const [result,setResult]=useState<'waiting'|'unavailable'|'sent'|'unknown'|'rejected'|'none'>('waiting');
  const active=useRef(false),busy=useRef(false);
  const update=useRef(0);
  async function reload(){
    const next=++update.current;
    const value=await readFullPublication(scope);
    if(!active.current||next!==update.current)return;
    if(value.state==='ready'){
      setState(value.data);
      setResult(prior=>prior==='waiting'||prior==='unavailable'?'none':prior);
    }else {setState(undefined);setResult('unavailable');}
  }
  useEffect(()=>{
    active.current=true;
    setPending(stored(scope));
    void reload();
    const stop=watchAccountSession(()=>{
      active.current=false;
      forgetFullPublication();
      setState(undefined);setPending(undefined);setIntent(undefined);setResult('unavailable');
    },true);
    return ()=>{active.current=false;stop();};
  // Reload is scoped to the gated workspace.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[scope]);

  async function submit(command:FullPublicationCommand,receipt:boolean){
    if(!active.current||busy.current)return;
    busy.current=true;
    try{
      const prior=stored(scope);
      if(receipt?prior?.requestId!==command.requestId:!!prior){setResult('unknown');return;}
      if(!receipt){
        sessionStorage.setItem(fullPublicationMarker(scope),JSON.stringify(command));
        setPending(command);
      }
      const outcome=await requestDraftMetadata(scope,j6OwnerPath,receipt?'/receipt':'',command);
      if(!active.current)return;
      const success=outcome.status===200&&outcome.match&&outcome.value?.state==='confirmed';
      if(success||(!receipt&&outcome.match&&[400,403,404,409].includes(outcome.status))){
        sessionStorage.removeItem(fullPublicationMarker(scope));
        setPending(undefined);
        setResult(success?'sent':'rejected');
        await reload();
      }else setResult('unknown');
    }catch{if(active.current)setResult(stored(scope)?'unknown':'unavailable');}
    finally{busy.current=false;}
  }

  const published=!!state?.snapshotId;
  const source=versions.items.find(item=>item.id===selection);
  const action=intent?.action==='withdraw'?text('撤回发布','Withdraw publication'):published?
    text('更新发布','Publish update'):state?.revision?text('重新发布','Republish'):text('发布网站','Publish website');
  const status=state?{published:text('已发布','Published'),withdrawn:text('已撤回','Withdrawn'),
    unpublished:text('未发布','Unpublished')}[fullPublicationState(state)]:
    result==='waiting'?text('正在读取发布状态','Reading publication status'):text('暂时无法确认发布状态','Publication status cannot be confirmed');
  const outcome={
    waiting:'',none:'',sent:text('持久回执已确认。','The durable receipt is confirmed.'),
    unavailable:text('发布资格或持久状态暂不可用。','Publishing permission or persistent state is unavailable.'),
    unknown:text('操作结果待核对。','The publication result is unconfirmed.'),
    rejected:text('发布状态或资格已变化，请重新检查。','The publication state or permission changed. Review it again.'),
  }[result];
  function open(action:'publish'|'withdraw'){
    if(!state||pending||action==='publish'&&(!source||!state.verifiedOrigin))return;
    confirm(false);
    setIntent({siteId:state.siteId,requestId:crypto.randomUUID(),action,publicationRevision:state.revision,
      sourceVersionId:action==='publish'?source!.id:null});
  }
  return <section className="publication-panel" aria-label={text('实际发布管理','Live publishing')}>
    {dirty&&<p className="publication-notice">{text('发布使用所选整站版本。未保存的修改会继续保留。','Publishing uses the selected site version. Unsaved edits stay in the editor.')}</p>}
    {outcome&&<p role="status">{outcome}</p>}
    {pending&&<div className="publication-notice">
      <p>{text('核对当前发布操作后可继续。','Check the current operation to continue.')}</p>
      <button className="dashboard-action dashboard-action-secondary" onClick={()=>void submit(pending,true)}>{text('用原操作核对','Check original operation')}</button>
    </div>}
    <section className="publication-state">
      <p className="publication-section-label">{text('实际发布状态','Live publication status')}</p>
      <h2 role="status">{status}</h2>
      {state&&<dl className="publication-summary">
        <div><dt>{text('当前公开版本','Current public version')}</dt><dd>{published?state.revision:text('当前无公开版本','None')}</dd></div>
        <div><dt>{text('已保存来源','Saved source')}</dt><dd>
          <label className="dashboard-visually-hidden" htmlFor="j6-saved-version">{text('选择整站版本','Choose a site version')}</label>
          <select className="site-preview-control" id="j6-saved-version" value={selection} onChange={event=>select(event.currentTarget.value)}>
            <option value="">{text('选择整站版本','Choose a site version')}</option>
            {versions.items.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          {versions.next&&<button type="button" className="dashboard-action" onClick={()=>void versions.older()}>{text('较早版本','Older versions')}</button>}
        </dd></div>
      </dl>}
      <div className="publication-actions">
        <button className="dashboard-action dashboard-action-text" onClick={()=>void reload()}>{text('重新读取状态','Refresh status')}</button>
        {published&&<button className="dashboard-action dashboard-action-text" data-publication-action="withdraw" disabled={!!pending} onClick={()=>open('withdraw')}>
          {text('撤回发布','Withdraw publication')}
        </button>}
        <button className="dashboard-action dashboard-action-primary" data-publication-action="publish" disabled={!state?.verifiedOrigin||!source||!!pending}
          onClick={()=>open('publish')}>{action}</button>
      </div>
    </section>
    {state&&<PublicationDetails address={state.verifiedOrigin}/>}
    {intent&&<PublicationReview title={action} action={action} confirmed={confirmed} onConfirmChange={confirm}
      onCancel={()=>setIntent(undefined)} disabled={!!pending} onSubmit={()=>{
        if(confirmed){setIntent(undefined);void submit(intent,false);}
      }}>
      {intent.action==='withdraw'?<p>{text('公开访问将停止。独立 PDF 分享继续按自身授权处理。','Public access will stop. Independent PDF shares keep their own authorization.')}</p>:
        <dl className="publication-facts">
          <div><dt>{text('已保存来源','Saved source')}</dt><dd>{versions.items.find(item=>item.id===intent.sourceVersionId)?.name}</dd></div>
          <div><dt>{text('公开范围','Public visibility')}</dt><dd>{text('所选版本的中英文公开栏目和固定图片。PDF 及隐藏栏目保持私有。',
            'Public Chinese and English sections and pinned images from this version. PDFs and hidden sections stay private.')}</dd></div>
        </dl>}
    </PublicationReview>}
  </section>;
}
