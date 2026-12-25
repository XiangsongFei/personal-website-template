'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import {watchAccountSession} from '../../lib/account/session-change';
import {uuid} from '../../lib/business/protocol.mjs';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto';
import {resumePreviewSource} from '../../lib/editor/resume-preview-source';
import {watchSavedPreviewChanges} from '../../lib/editor/saved-preview-change';
import {fullPublicationMarker,j6OwnerPath,type FullPublicationCommand} from '../../lib/publication/j6-release-contract';
import {normalizeSlug,siteHost} from '../../lib/publication/workspace-site';
import {addressPath,reviewOrigin,textReviewPath,type TextReview,type TextStatus} from '../../lib/publication/text-review';
import {FullSitePreview} from './full-site-preview';
import {PublicationReview} from './publication-review';
import {useUiLocale} from './ui-locale';
import './publication-panel.css';

type Intent={command:FullPublicationCommand;review?:TextReview};
type Phase='loading'|'ready'|'preparing'|'sending'|'checking'|'unknown'|'denied'|'unavailable';
type Notice='confirmed'|'taken'|'conflict'|'invalid'|'storage'|'copied'|'copyFailed'|'failed'|'changed';

async function scoped<T>(path:string,scope:string,body?:object){
  const response=await fetch(path,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',
    redirect:'error',signal:AbortSignal.timeout(15000),headers:{[workspaceScopeHeader]:scope,
      ...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  const match=response.headers.get(workspaceScopeHeader)===scope;
  return {status:response.status,match,data:match?await response.json() as T:null};
}

function readPending(scope:string,siteId:string):FullPublicationCommand|undefined{
  const raw=sessionStorage.getItem(fullPublicationMarker(scope));
  if(raw===null)return;
  const value=JSON.parse(raw);
  if(value?.siteId!==siteId||!uuid(value.requestId)||!Number.isSafeInteger(value.publicationRevision)||
    value.publicationRevision<0||(value.action==='publish'?!uuid(value.sourceVersionId):
      value.action!=='withdraw'||value.sourceVersionId!==null))throw Error('Invalid release marker');
  return value;
}

export function TextSiteRelease({scope,siteId,persistent,managed=false,privateReview=false}:{privateReview?:boolean;managed?:boolean;scope:string;siteId:string;persistent:boolean}){
  const {locale}=useUiLocale();
  const t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const [language,setLanguage]=useState(locale);
  const [state,setState]=useState<TextStatus>();
  const [phase,setPhase]=useState<Phase>('loading');
  const [notice,setNotice]=useState<Notice>();
  const [slug,setSlug]=useState('');
  const [availability,setAvailability]=useState<'available'|'taken'|'error'|'checking'|'reserving'>();
  const general=!!state?.reservation;
  const reserved=state?.reservation?.slug;
  const legacy=privateReview&&!!state&&!general;
  const label=normalizeSlug(slug);
  const host=privateReview&&label?siteHost(label):undefined;
  const reviewOnly=privateReview&&!state?.publishing;
  const busyAddress=availability==='checking'||availability==='reserving';
  const [contact,setContact]=useState(false);
  const [email,setEmail]=useState(false);
  const [links,setLinks]=useState(false);
  const [intent,setIntent]=useState<Intent>();
  const [confirmed,confirm]=useState(false);
  const [retry,setRetry]=useState(false);
  const [pending,setPending]=useState<FullPublicationCommand>();
  const loadedRevision=useRef<number|undefined>(undefined);
  const generation=useRef(0),locked=useRef(false),active=useRef(false);
  const reload=useCallback(async()=>{
    if(locked.current||!active.current)return;
    const id=++generation.current;
    setIntent(undefined);setRetry(false);
    setPhase('loading');
    try{
      const {status,match,data}=await scoped<TextStatus>(textReviewPath,scope);
      if(id!==generation.current)return;
      if(!match||status!==200||data?.siteId!==siteId||
        (data.verifiedOrigin!==null&&(!data.slug||data.verifiedOrigin!==reviewOrigin(data.slug,privateReview?siteHost(data.slug):undefined)))){
        setState(undefined);
        setPhase([401,403,409].includes(status)?'denied':'unavailable');
        return;
      }
      setState(data);
      if(privateReview){
        setSlug(data.reservation?data.reservation.slug??'':'xiangsongfei');
        setAvailability(undefined);
      }
      // Background refresh must not reverse an unpublished privacy change.
      if(data.slug&&data.revision!==loadedRevision.current){
        setSlug(data.slug);
        setContact(data.contact);
        setLinks(data.links);
        setEmail(!!data.email);
      }
      loadedRevision.current=data.revision;
      const stored=privateReview&&!data.reservation?undefined:readPending(scope,siteId);
      setPending(stored);
      setPhase(stored?'unknown':'ready');
    }catch{
      if(id===generation.current){setState(undefined);setPhase('unavailable');}
    }
  },[scope,siteId,privateReview]);
  useEffect(()=>{
    active.current=true;
    void reload();
    const stop=watchAccountSession(()=>{
      active.current=false;
      generation.current++;
      setState(undefined);setIntent(undefined);setPending(undefined);setSlug('');setPhase('denied');
    },true);
    const refresh=()=>{if(!document.hidden&&!locked.current)void reload();};
    const saved=watchSavedPreviewChanges(scope,false,refresh);
    window.addEventListener('pageshow',refresh);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{
      active.current=false;generation.current++;
      stop();saved();
      window.removeEventListener('pageshow',refresh);
      document.removeEventListener('visibilitychange',refresh);
    };
  },[reload,scope]);

  async function choose(action:'check'|'reserve'){
    if(!general||reserved||busyAddress||!label||locked.current||phase!=='ready')return;
    const id=++generation.current;
    locked.current=true;setNotice(undefined);setAvailability(action==='check'?'checking':'reserving');
    try{
      const reply=await scoped<NonNullable<TextStatus['reservation']>>(addressPath,scope,{siteId,slug:label,action});
      if(id!==generation.current||!active.current)return;
      if(!reply.match||reply.status!==200||!reply.data){
        setAvailability(reply.match&&reply.status===409?'taken':'error');return;
      }
      if(action==='check')setAvailability(reply.data.available?'available':'taken');
      else if(reply.data.slug===label){
        setState(current=>current&&({...current,reservation:reply.data!}));setAvailability(undefined);
      }else setAvailability('error');
    }catch{if(id===generation.current)setAvailability('error');}
    finally{locked.current=false;}
  }
  const origin=reviewOrigin(slug,host);
  const live=!!state?.snapshotId;
  const changed=state&&(state.pendingChanges||contact!==state.contact||links!==state.links||email!==!!state.email);
  const canPublish=!!state&&!!origin&&(!general||reserved===slug&&state.reservation?.state!=='unavailable')&&(!live||changed);
  const publish=live?t('更新网站','Update website'):state?.revision?t('重新发布','Republish'):t('发布网站','Publish website');
  const withdraw=t('撤回网站','Withdraw website');
  const action=intent?.command.action==='withdraw'?withdraw:publish;
  async function prepare(withdrawing:boolean){
    if(phase!=='ready'||!state||locked.current||(!withdrawing&&!canPublish))return;
    const id=++generation.current;
    confirm(false);setNotice(undefined);
    const base={siteId,requestId:crypto.randomUUID(),publicationRevision:state.revision};
    if(withdrawing){
      setIntent({command:{...base,action:'withdraw',sourceVersionId:null}});
      return;
    }
    setPhase('preparing');
    try{
      const {match,status,data}=await scoped<TextReview>(textReviewPath,scope,{siteId,slug,contact,links,...(persistent?{email}:{}),revision:state.revision});
      if(id!==generation.current)return;
      if([401,403].includes(status)){setState(undefined);setPhase('denied');return;}
      if(!match||status!==200||!data||!uuid(data.versionId)||data.revision!==state.revision||
        data.origin!==origin||data.text?.siteId!==siteId||!resumePreviewSource({kind:'saved',snapshot:data.text},language)){
        if(status===409&&match&&!state.slug){
          // An available-looking address can be claimed while the dialog is
          // open. Never infer availability from formatting or a failed read.
          const current=await scoped<TextStatus>(textReviewPath,scope);
          if(id!==generation.current)return;
          setNotice(current.match&&current.status===200&&current.data?.siteId===siteId&&
            current.data.revision===state.revision&&!current.data.slug?'taken':'conflict');
        }else setNotice(status===409?'conflict':status===400?'invalid':'failed');
      }else{
        setLanguage(locale);
        setIntent({command:{...base,action:'publish',sourceVersionId:data.versionId},review:data});
      }
    }catch{if(id===generation.current)setNotice('failed');}
    finally{if(id===generation.current)setPhase(previous=>previous==='preparing'?'ready':previous);}
  }

  async function submit(command:FullPublicationCommand,lookup=false,resend=false){
    if((reviewOnly&&command.action==='publish'&&!lookup)||!active.current||locked.current)return;
    if(resend||lookup){
      if(phase!=='unknown'||(resend&&!retry))return;
    }else if(!confirmed||phase!=='ready')return;
    locked.current=true;
    ++generation.current;
    setNotice(undefined);setIntent(undefined);setRetry(false);
    try{
      const previous=readPending(scope,siteId);
      if(lookup||resend?JSON.stringify(previous)!==JSON.stringify(command):!!previous){
        locked.current=false;
        await reload();
        return;
      }
      if(!lookup&&!resend)sessionStorage.setItem(fullPublicationMarker(scope),JSON.stringify(command));
    }catch{locked.current=false;setNotice('storage');return;}
    setPending(command);
    setPhase(lookup?'checking':'sending');
    try{
      const {status,match,data}=await scoped<{state:string;code?:string;receipt?:{site_id:string;requestId:string}}>(j6OwnerPath+(lookup?'/receipt':''),scope,general&&!lookup&&command.action==='publish'?
        {...command,confirmation:{version:command.sourceVersionId,accept:true,languages:['zh','en']}}:command);
      if(!active.current)return;
      const success=match&&status===200&&data?.state==='confirmed'&&data.receipt?.site_id===siteId&&
        data.receipt.requestId===command.requestId;
      const rejected=match&&!lookup&&((status===409&&data?.code==='REQUEST_CONFLICT')||
        (status===403&&data?.code==='BUSINESS_DENIED')||(status===400&&data?.code==='INVALID_INPUT'));
      if(success||rejected){
        sessionStorage.removeItem(fullPublicationMarker(scope));
        setPending(undefined);
        setNotice(success?'confirmed':'changed');
        locked.current=false;
        await reload();
      }else{
        setRetry(lookup&&match&&status===200&&data?.state==='unknown');
        setPhase('unknown');
      }
    }catch{if(active.current)setPhase('unknown');}
    finally{locked.current=false;}
  }

  const mode=general&&!reviewOnly?t('网站管理','Website management'):privateReview?t('仅本人可见','Only you can see this'):managed?t('签名接口 · 隔离测试','Signed RPC · Isolated test'):persistent?t('本地数据库','Local database'):t('本地模拟','Local simulation');
  const address=state?.verifiedOrigin;
  const review=intent?.review;
  const preview=review&&resumePreviewSource({kind:'saved',snapshot:review.text},language);
  const localized=preview?.preview.content.profile.translations;
  const missingName=localized&&(!localized.zh.name.trim()?'zh':!localized.en.name.trim()?'en':null);
  const messages={
    confirmed:t('操作已确认。','Operation confirmed.'),
    changed:t('发布失败，版本或权限已变化。请重新检查。','The version or permission changed. Review again.'),
    taken:t('网址已被占用，请换一个网址。','This address is taken. Choose a different one.'),
    conflict:t('发布版本已变化，请刷新状态并重新预览。','The release changed. Refresh the status and review again.'),
    invalid:t('请先保存至少一种语言的姓名。','Save a name in at least one language first.'),
    storage:t('无法保留操作编号，未提交。','Could not store the operation ID. Nothing was sent.'),
    failed:t('无法准备发布预览，请重试。','Could not prepare the preview. Try again.'),
    copied:t('链接已复制。','Link copied.'),copyFailed:t('请手动复制上方链接。','Copy the link above manually.'),
  };
  const status={
    ready:live?changed?t('已发布 · 有待发布修改','Published · Changes pending'):t('已发布','Published'):
      state?.revision?t('已撤回','Withdrawn'):t('未发布','Unpublished'),
    loading:t('读取状态中','Checking status'),preparing:t('生成发布预览中','Preparing preview'),
    sending:pending?.action==='withdraw'?t('撤回中','Withdrawing'):live?t('更新中','Updating'):t('发布中','Publishing'),
    checking:t('核对回执中','Checking receipt'),unknown:t('结果待确认，请核对原操作。','Result unknown. Check the original operation.'),
    denied:t('会话已变化，请重新登录。','Session changed. Sign in again.'),
    unavailable:t('发布状态暂不可用。','Publication status unavailable.'),
  }[phase];
  return <section className="website-management text-release" aria-labelledby="release-title" data-release-phase={phase}>
    <h2 id="release-title">{t('个人网址与发布','Address & publishing')+' · '+mode}</h2>
    <p>{general&&!reviewOnly?t('保存只更新私人资料。请在公开前核对中英文内容及展示范围。','Saving changes only your private draft. Review both languages and visibility before publishing.'):privateReview?t('保存只会更新私人资料。你可以检查中英文内容和公开范围，网站目前不会对外开放。','Saving updates your private draft. Review both languages and visibility here. Your site stays private.'):t('仅在隔离测试中可访问。首次发布后保留网址，撤回后私人资料仍保留。','Only available in isolated tests. The first release reserves the address. Withdrawal keeps your draft.')}</p>
    <p role="status" className="website-status-value">{status}</p>
    {state&&<>
      {live&&changed&&<p>{t('访客仍在查看上次发布的版本。更新前，请检查双语预览和公开范围。',
        'Visitors still see the previous version. Review both languages and visibility before updating.')}</p>}
      {state.publishedAt&&<p>{t('最近发布','Last published')} <time dateTime={state.publishedAt}>{new Date(state.publishedAt).toLocaleString(locale)}</time>
        {' · '}{t('操作版本','Revision')} {state.revision}</p>}
      {!privateReview&&!state.revision&&<p>{t('先保存姓名和资料，再选择网址。预览并确认后，访客才能看到网站。','Save your name and details, then choose an address. Review and confirm before visitors can see the site.')}</p>}
      {!live&&state.revision>0&&<p>{t('网站已停止公开访问。你可以继续编辑并保存，再用原网址重新发布。','Visitors can no longer open the site. Save your edits and republish at the same address.')}</p>}
      {!live&&state.changedAt&&<p>{t('撤回时间','Withdrawn on')} <time dateTime={state.changedAt}>{new Date(state.changedAt).toLocaleString(locale)}</time></p>}
      {live&&address&&phase==='ready'&&<div className="website-status-actions">
        <a target="_blank" rel="noopener noreferrer" href={address} aria-label={t('查看网站','View website')+' · '+address}>{address} ↗</a>
        <button className="dashboard-action dashboard-action-secondary" onClick={async()=>{
          try{await navigator.clipboard.writeText(address);setNotice('copied');}catch{setNotice('copyFailed');}
        }}>{t('复制链接','Copy link')}</button>
      </div>}
      <fieldset disabled={phase!=='ready'||busyAddress}>
        <div className="website-field">
          <label htmlFor="release-slug">{t('个人网址','Personal address')}</label>
          <input id="release-slug" value={slug} maxLength={48} readOnly={legacy||!!reserved||!!state.slug} autoCapitalize="none" spellCheck={false}
            aria-invalid={!!slug&&!origin||notice==='taken'} aria-describedby="release-address" onChange={e=>{setSlug(general?e.target.value.toLowerCase():e.target.value);setAvailability(undefined);setNotice(undefined);}}/>
          <p id="release-address" aria-live="polite">  {general?reserved?origin:!label?t('输入 3–48 个英文字母、数字或连接符，以字母开头。','Use 3–48 letters, digits or hyphens. Start with a letter.'):
            t('拟用网址 · ','Proposed address · ')+origin:privateReview?origin:notice==='taken'?messages.taken:state.slug?
            live?t('首次发布后网址固定。','This address is fixed after the first publication.'):
              t('网址已保留，重新发布后才可访问。','This address is reserved. Republish to make it available.'):
            origin?t('拟用网址 · 尚未预留 ','Proposed address · Not reserved ')+origin:t('3–48 位小写字母、数字或连字符，字母开头，结尾不能是连字符，避开保留名。',
            'Use 3–48 lowercase letters, numbers or hyphens. Start with a letter. Avoid reserved names and trailing hyphens.')}</p>
          {general&&!reserved&&<div className="website-status-actions">
            <button type="button" className="dashboard-action dashboard-action-secondary" disabled={!label} onClick={()=>void choose('check')}>{t('检查网址','Check address')}</button>
            {availability==='available'&&<button type="button" className="dashboard-action dashboard-action-primary" onClick={()=>void choose('reserve')}>{t('确认预留此网址','Reserve this address')}</button>}
          </div>}
          {general&&<p role="status">{reserved?({
            reserved:t('已预留，域名尚未配置。','Reserved. Domain setup has not started.'),
            dns:t('域名解析准备中。','DNS setup in progress.'),
            certificate:t('安全证书准备中。','Certificate pending.'),
            verified:t('网址已验证。','Address verified.'),
            unavailable:t('网址暂不可用。','Address unavailable.'),
            unclaimed:''
          })[state.reservation!.state]:availability==='available'?t('可以申请。每站仅可预留一个网址，确认后不能自行更换。预留不会公开网站。','Available. Each site can reserve one address. It cannot be changed here. Reservation does not publish your site.'):
            availability==='taken'?messages.taken:availability==='error'?t('未能确认结果，请刷新状态。','Refresh to confirm the result.'):
            busyAddress?t('正在核对网址…','Checking the address…'):t('请先检查并预留网址，再查看审核。','Check and reserve an address before review.')}</p>}
        </div>
        <p>{t('仅发布已保存的双语资料和外观。隐藏栏目和文件保持私有。可另选以下内容。','Publish saved bilingual text and appearance only. Hidden sections and files stay private. Optional additions')}</p>
        <div className="website-options">
          <label><input type="checkbox" checked={contact} onChange={e=>setContact(e.target.checked)}/>{t('联系栏目','Contact section')}</label>
          {persistent&&<label><input type="checkbox" checked={email} onChange={e=>setEmail(e.target.checked)}/>{t('邮箱','Email')}</label>}
          <label><input type="checkbox" checked={links} onChange={e=>setLinks(e.target.checked)}/>{persistent?t('社交链接','Social links'):t('邮箱与社交链接','Email and social links')}</label>
        </div>
        <div className="website-status-actions">
          <button className="dashboard-action dashboard-action-primary" disabled={!canPublish} onClick={()=>void prepare(false)}>{reviewOnly?t('查看发布前审核','Review before publishing'):publish}</button>
          {live&&<button className="dashboard-action dashboard-action-secondary" onClick={()=>void prepare(true)}>{withdraw}</button>}
        </div>
      </fieldset>
    </>}
    {phase==='unknown'&&pending&&<button className="dashboard-action dashboard-action-secondary" onClick={()=>void submit(pending,true)}>{t('核对原操作','Check original operation')}</button>}
    {phase==='unknown'&&retry&&pending&&<button className="dashboard-action dashboard-action-secondary"
      onClick={()=>void submit(pending,false,true)}>{pending.action==='withdraw'?t('按原编号重试撤回','Retry original withdrawal'):t('按原编号重试发布','Retry original publication')}</button>}
    {['unavailable','ready','unknown'].includes(phase)&&<button className="dashboard-action dashboard-action-text" onClick={()=>void reload()}>{t('刷新状态','Refresh status')}</button>}
    {notice&&notice!=='taken'&&<p role="status">{messages[notice]}</p>}
    {intent&&<PublicationReview readOnly={reviewOnly&&intent.command.action==='publish'} title={reviewOnly&&intent.command.action==='publish'?t('发布前审核 · 仅本人可见','Private review'):action+' · '+mode} action={action} confirmed={confirmed} onConfirmChange={confirm}
      onCancel={()=>setIntent(undefined)} onSubmit={()=>void submit(intent.command)}>
      {review&&preview?<><p>{review.origin}</p>{general&&!reviewOnly&&<p>{t('审核有效期为 15 分钟。确认后将同时公开审核中的中英文内容。','Review expires in 15 minutes. Confirming publishes both languages as shown.')}</p>}
        <p>{reviewOnly?t('这是已保存内容的私人预览，关闭后仍不会发布。','This saved preview stays private.'):t('确认后将发布以下已保存版本的中英文内容。','Confirm to publish both languages of this saved version.')}</p>
        {missingName&&<p className="publication-notice">{missingName==='zh'?
          t('未填写中文姓名，中文页将显示“个人简历”。','No Chinese name is saved. The Chinese page will show “个人简历”.'):
          t('未填写英文姓名，英文页将显示“Résumé”。','No English name is saved. The English page will show “Résumé”.')}</p>}
        <p>{t('联系栏目','Contact section')} · {contact?t('公开','Public'):t('私人','Private')}
          {persistent&&<>　{t('邮箱','Email')} · {email?t('公开','Public'):t('私人','Private')}</>}
          　{persistent?t('社交链接','Social links'):t('邮箱与社交链接','Email and social links')} · {links?t('公开','Public'):t('私人','Private')}</p>
        <FullSitePreview preview={preview.preview} module="profile" fullSite snapshot locale={language}
          onLocaleChange={setLanguage} appearance={review.appearance??undefined}/></>:
        <p>{t('撤回后访客无法继续访问，已保存的私人草稿不受影响。','Visitors will lose access. Your saved private draft will remain available.')}</p>}
    </PublicationReview>}
  </section>;
}
