'use client';
import {TextSiteRelease} from './text-site-release';
import {WorkspaceLink} from './workspace-link';
import {useEffect, useRef, useState, type FormEvent} from 'react';
import {useUiLocale} from './ui-locale';
import {watchAccountSession} from '../../lib/account/session-change';
import {readFullPublication,readPublication} from './use-publication-candidate';
import {fullPublicationState} from '../../lib/publication/j6-release-contract';
import {siteStatusTitle, validSiteSlug, type SiteCreationIntent, type SiteViewModel} from '../../lib/site/model';
import {readSetupReceipt,submitOwnerSetup} from '../../lib/site/owner-setup-client';
import {validOwnerSiteName} from '../../lib/site/owner-setup-contract';
import {usePreviewCapabilities,useWorkspaceScope} from './workspace-draft';

function WebsitePublication({scope,siteId,fullPublication}:{scope:string;siteId:string;fullPublication:boolean}){
  const {locale}=useUiLocale();
  const text=(zh:string,en:string)=>locale==='zh'?zh:en;
  const [read,setRead]=useState<Awaited<ReturnType<typeof readPublication|typeof readFullPublication>>>({state:'loading'});
  useEffect(()=>{
    const controller=new AbortController();
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(15_000)]);
    const stop=watchAccountSession(()=>{controller.abort();setRead({state:'denied'});},true);
    const readStatus=fullPublication?readFullPublication:readPublication;
    void readStatus(scope,signal).then(value=>{
      if(!controller.signal.aborted)setRead(value.state==='ready'&&value.data.siteId!==siteId?{state:'unavailable'}:value);
    });
    return ()=>{controller.abort();stop();};
  },[scope,siteId,fullPublication]);
  const status=read.state==='ready'?('status' in read.data?read.data.status:fullPublicationState(read.data)):read.state;
  const labels={
    loading:text('正在读取发布状态。','Reading publication status.'),
    unavailable:text('当前无法确认发布状态。','Publication status cannot be confirmed.'),
    denied:text('当前会话没有发布读取资格。','This session cannot read publication status.'),
    'no-site':text('当前无法确认本站的发布状态。','Publication status cannot be confirmed for this website.'),
    unpublished:text('未发布','Unpublished'),published:text('已发布','Published'),
    'pending-update':text('已发布 · 有待发布变化','Published · Saved changes pending'),
    withdrawn:text('已撤回','Withdrawn'),
  };
  return <div data-website-publication>
    <p role="status">{labels[status]}</p>
    {read.state==='ready'&&read.data.verifiedOrigin?
      <p>{text('已验证公开地址','Verified public address')} <code>{read.data.verifiedOrigin}</code></p>:
      <p>{text('暂无可展示的已验证公开地址。','No verified public address is available to display.')}</p>}
  </div>;
}

export function WebsiteWorkspace({model,publicationScope,fullPublication=false,textRehearsal=false}: {textRehearsal?:false|'memory'|'postgres'|'managed'|'owner';model: SiteViewModel;publicationScope?:string;fullPublication?:boolean}) {
  const {productText}=usePreviewCapabilities();
  const {locale} = useUiLocale();
  const text = (zh: string, en: string) => locale === 'zh' ? zh : en;
  const [guide, setGuide] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const scope=useWorkspaceScope();
  const canPreview=productText||textRehearsal;
  const activation=model.state==='private';
  const expectedSiteId=activation?model.siteId:model.state==='ready'?model.sites[0]?.siteId:undefined;
  const [hasPendingReceipt,setHasPendingReceipt]=useState(false);
  useEffect(()=>{
    if(!guide)setHasPendingReceipt(!!scope&&!!readSetupReceipt(scope));
  },[scope,guide]);
  const checkPending=(model.state==='ready'||activation)&&hasPendingReceipt;
  const guideAvailable = activation||checkPending||model.state==='empty'||model.state==='unavailable';
  return <div className="website-workspace">
    <section className="dashboard-intro"><h1>{text('我的网站', 'My website')}</h1><p>{(textRehearsal==='managed'||textRehearsal==='owner')?text('保存资料后即可生成私人网站。只有确认发布后，访客才能查看。','Generate a private website from saved details. Visitors only see it after you confirm publication.'):text('查看站点状态、公开地址与建站信息。', 'Review your website status, public address and setup details.')}</p></section>
    {(textRehearsal==='managed'||textRehearsal==='owner')&&expectedSiteId&&<div className="website-status-actions">
      <WorkspaceLink href="/dashboard/editor?preview=saved" className="dashboard-action dashboard-action-primary">{text('生成私人预览','Generate private preview')}</WorkspaceLink>
      <WorkspaceLink href="/dashboard/editor#profile" className="dashboard-action dashboard-action-secondary">{text('编辑资料','Edit profile')}</WorkspaceLink>
    </div>}
    <section className="website-status" hidden={!!textRehearsal&&!!expectedSiteId} aria-labelledby="website-status-title" aria-busy={model.state === 'loading'}>
      <h2 id="website-status-title">{text('网站状态', 'Website status')}</h2>
      <p className="website-status-value">{siteStatusTitle(model, locale)}</p>
      <div role={['denied','revoked','unavailable'].includes(model.state) ? 'alert' : 'status'}>
        {model.state === 'loading' && <p>{text('正在确认你的网站信息，请稍候。', 'Checking your website information. Please wait.')}</p>}
        {model.state === 'empty' && <p>{model.creationEnabled?
          text('当前账户还没有网站。请通过建站引导创建私人站点。','This account has no website yet. Use the setup guide to create a private site.'):
          text('当前账户还没有网站。你可以查看建站引导，真实创建尚未开放。', 'This account has no website yet. Explore the setup guide; real creation is not available.')}</p>}
        {activation && <p>{model.creationEnabled ?
          text('你可以继续编辑和预览私人简历。准备好后，确认网站设置再选择何时发布。',
            'You can keep editing and previewing your private resume. Confirm your website settings when you are ready, then choose when to publish.') :
          text('网站激活暂未开放。你仍可编辑和预览简历。', 'Website activation is currently unavailable. You can still edit and preview your resume.')}</p>}
        {model.state === 'unavailable' && <p>{text('目前无法确认你是否已有网站。', 'We cannot confirm whether this account already has a website.')}</p>}
        {model.state === 'denied' && <p>{text('当前账户未获站点读取授权。', 'This account is not authorized to read website information.')}</p>}
        {model.state === 'revoked' && <p>{text('站点业务资格已撤销。站点读取与创建保持关闭；账户与安全仍可使用。', 'Website eligibility has been revoked. Website reads and creation remain closed; account security is still available.')}</p>}
      </div>
      {!textRehearsal && model.state === 'ready' && model.sites.map(site => <div className="website-summary" key={site.siteId}>
        <h3>{site.name ?? text('网站名称暂不可用', 'Website name unavailable')}</h3>
        <dl><div><dt>Slug</dt><dd>{site.slug ?? text('暂不可用', 'Unavailable')}</dd></div><div><dt>{text('内容语言', 'Content language')}</dt><dd>{site.contentLanguage === 'zh' ? '中文' : site.contentLanguage === 'en' ? 'English' : text('暂不可用', 'Unavailable')}</dd></div></dl>
        <details><summary>{text('站点标识', 'Website identifier')}</summary><code>{site.siteId}</code></details>
      </div>)}
      {!guide && guideAvailable && <div className="website-status-actions">
        <button ref={trigger} type="button" className="dashboard-action dashboard-action-primary" onClick={()=>setGuide(true)}>{checkPending?text('核对原请求','Check original request'):
          activation?(model.creationEnabled?text('激活网站','Activate website'):text('查看激活引导','Explore the activation guide')):
          text('查看首次建站引导', 'Explore the setup guide')}</button>
        {model.state === 'unavailable' && <button type="button" className="dashboard-action dashboard-action-text" onClick={()=>location.reload()}>{text('重新读取状态', 'Reload status')}</button>}
      </div>}
    </section>
    {guide && guideAvailable && <WebsiteGuide key={scope} scope={scope} canCreate={model.creationEnabled} activation={activation}
      expectedSiteId={expectedSiteId}
      onClose={()=>{setGuide(false);requestAnimationFrame(()=>trigger.current?.focus());}}/>}
    {textRehearsal&&scope&&expectedSiteId?<TextSiteRelease privateReview={textRehearsal==='owner'} persistent={textRehearsal!=='memory'} managed={textRehearsal==='managed'} key={scope+expectedSiteId} scope={scope} siteId={expectedSiteId}/>:
    <section className="website-address" aria-labelledby="website-address-title">
      <h2 id="website-address-title">{text('网站地址', 'Website addresses')}</h2>
      <dl>
        <div><dt>{text('平台默认地址','Platform address')}</dt><dd>{activation?text('激活后可配置平台地址。','The platform address is configured when the website is activated.'):
          text('当前无法确认平台地址状态。','Platform address status cannot currently be verified.')}</dd></div>
        <div><dt>{text('自定义域名','Custom domain')}</dt><dd>{text('当前无法确认自定义域名状态。','Custom domain status cannot currently be verified.')}</dd></div>
        <div><dt>{text('平台域名服务','Domain service')}</dt><dd>{text('域名购买与配置服务待开放。','Domain purchases and setup will be available later.')}</dd></div>
        {publicationScope && model.state==='ready' && <div><dt>{text('发布状态','Publication status')}</dt><dd>
          {model.sites.map(site=><WebsitePublication key={publicationScope+site.siteId+fullPublication}
            scope={publicationScope} siteId={site.siteId} fullPublication={fullPublication}/>)}
        </dd></div>}
      </dl>
    </section>}
    <section className="website-management" aria-labelledby="website-management-title">
      <h2 id="website-management-title">{text('网站管理','Website management')}</h2>
      {canPreview&&<p>{text('采用 AI 建议后，请先在编辑器保存草稿。已保存预览只显示保存成功的内容，不会公开网站。',
        'Save your draft after applying AI suggestions. The saved preview only shows confirmed changes and stays private.')}</p>}
      <div className="website-status-actions">
        {canPreview&&<WorkspaceLink href="/dashboard/editor?preview=saved" className="dashboard-action dashboard-action-primary">{text('预览已保存网站','Preview saved site')}</WorkspaceLink>}
        <WorkspaceLink href="/dashboard/editor?preview=1" className="dashboard-action dashboard-action-secondary">{text('完整网站预览','Full website preview')}</WorkspaceLink>
        <WorkspaceLink href="/dashboard/editor?preview=appearance" className="dashboard-action dashboard-action-secondary">{text('网站设置','Website settings')}</WorkspaceLink>
        {(!textRehearsal||textRehearsal==='owner')&&<WorkspaceLink href="/dashboard/editor?preview=publication" className="dashboard-action dashboard-action-secondary">{productText&&!publicationScope&&!textRehearsal?text('发布演示','Publishing demo'):text('预览与发布','Preview & publish')}</WorkspaceLink>}
        <WorkspaceLink href="/account" className="dashboard-action dashboard-action-text">{text('账户与安全', 'Account & security')} →</WorkspaceLink>
      </div>
    </section>
  </div>;
}

function WebsiteGuide({scope,canCreate,activation,expectedSiteId,onClose}: {
  scope?:string;canCreate:boolean;activation:boolean;expectedSiteId?:string;onClose: () => void;
}) {
  const {locale} = useUiLocale();
  const text = (zh: string, en: string) => locale === 'zh' ? zh : en;
  const [step, setStep] = useState(0);
  const [intent, setIntent] = useState<SiteCreationIntent>({name:'',slug:'',contentLanguage:'zh',initialTemplate:'minimal-resume'});
  const [errors, setErrors] = useState<{name?: boolean; slug?: boolean}>({});
  const [pending,setPending]=useState(false);
  const [sending,setSending]=useState(false);
  const [result,setResult]=useState<Awaited<ReturnType<typeof submitOwnerSetup>>>();
  const operation=useRef<AbortController|null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const nameField = useRef<HTMLInputElement>(null), slugField = useRef<HTMLInputElement>(null);
  useEffect(()=>{heading.current?.focus();},[step]);
  useEffect(()=>{
    if(!scope)return;
    const controller=new AbortController();
    operation.current=controller;
    if(readSetupReceipt(scope))queueMicrotask(()=>{
      if(!controller.signal.aborted){setPending(true);setStep(2);}
    });
    const stop=watchAccountSession(()=>{controller.abort();setResult('workspace-changed');setSending(false);},true);
    return ()=>{controller.abort();stop();};
  },[scope]);
  const names = [text('网站信息', 'Website details'),text('语言与模板', 'Language & template'),text('检查建站意向', 'Review your choices')];
  function next(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(step === 0) {
      const invalid = {name: !validOwnerSiteName(intent.name.trim()), slug: !validSiteSlug(intent.slug)};setErrors(invalid);
      if(invalid.name || invalid.slug) {requestAnimationFrame(()=>{(invalid.name ? nameField : slugField).current?.focus();});return;}
    }
    setStep(Math.min(step+1,2));
  }
  async function create(){
    const signal=operation.current?.signal;
    if(!scope||!signal||signal.aborted||sending||(!pending&&!canCreate))return;
    setSending(true);
    const input=pending?undefined:{requestId:crypto.randomUUID(),name:intent.name.trim(),slug:intent.slug,contentLanguage:intent.contentLanguage};
    try{
      const reply=await submitOwnerSetup(scope,signal,input,expectedSiteId);
      if(signal.aborted)return;
      if(reply==='created'){location.reload();return;}
      setResult(reply);
      setPending(!!readSetupReceipt(scope));
    }finally{if(!signal.aborted)setSending(false);}
  }
  const resultText={
    invalid:text('请检查网站名称和 Slug。','Check the website name and slug.'),
    denied:text('当前会话没有建站资格。','This session is not eligible to create a site.'),
    closed:activation?text('网站激活暂不可用。','Website activation is temporarily unavailable.'):
      text('建站暂不可用。','Site creation is temporarily unavailable.'),
    conflict:text('当前账户已有站点，或 Slug 已被占用。','This account already has a site or the slug is reserved.'),
    unknown:text('暂未确认建站结果。请核对原请求。','The result is still unconfirmed. Check the original request.'),
    'workspace-changed':text('工作区已变化，请重新加载。','The workspace has changed. Reload the page.'),
    created:'',
  };
  const title = !activation ? text('首次建站引导', 'First website guide') :
    canCreate ? text('激活网站', 'Activate website') : text('网站激活引导', 'Website activation guide');
  return <section className="website-guide" aria-labelledby="website-guide-title">
    <div className="website-guide-heading"><h2 id="website-guide-title" tabIndex={-1} ref={heading}>{title}</h2><button className="dashboard-action dashboard-action-text" type="button" onClick={onClose}>{text('关闭引导', 'Close guide')}</button></div>
    <ol className="website-steps" aria-label={text('建站步骤', 'Setup steps')}>{names.map((name,i)=><li key={i} aria-current={i===step?'step':undefined}><span>{i+1}</span>{name}</li>)}</ol>
    <form className="website-guide-form" onSubmit={next} method="post" action="/dashboard/website" noValidate>
      <h3>{names[step]}</h3>
      {step===0 && <>
        <div className="website-field"><label htmlFor="site-name">{text('网站名称', 'Website name')}</label><input ref={nameField} id="site-name" name="name" value={intent.name} maxLength={80} required autoComplete="off" aria-invalid={errors.name || undefined} aria-describedby={errors.name?'site-name-error':undefined} onChange={e=>{setIntent({...intent,name:e.target.value});setErrors(previous=>({...previous,name:false}));}}/>{errors.name && <p id="site-name-error" role="alert">{text('请输入 1–80 个字符的网站名称。', 'Enter a website name of 1–80 characters.')}</p>}</div>
        <div className="website-field"><label htmlFor="site-slug">Slug</label><input ref={slugField} id="site-slug" name="slug" value={intent.slug} maxLength={48} required autoCapitalize="none" spellCheck={false} autoComplete="off" aria-invalid={errors.slug || undefined} aria-describedby={'site-slug-hint'+(errors.slug?' site-slug-error':'')} onChange={e=>{setIntent({...intent,slug:e.target.value});setErrors(previous=>({...previous,slug:false}));}}/><p id="site-slug-hint">{text('3–48 位小写英文字母、数字或连字符，字母开头、字母或数字结尾，不使用保留名称。仅检查格式，不代表可用或已预留。', 'Use 3–48 lowercase letters, digits or hyphens; start with a letter, end with a letter or digit, and avoid reserved names. Format checks do not confirm availability or reserve a slug.')}</p>{errors.slug && <p id="site-slug-error" role="alert">{text('请按上述规则调整 Slug。', 'Adjust the slug to match the format above.')}</p>}</div>
      </>}
      {step===1 && <>
        <fieldset><legend>{activation?text('网站默认语言','Default website language'):text('简历内容语言', 'Resume content language')}</legend><p>{activation?
          text('设置访问网站时默认显示的语言。你的中英文内容会保留。','Choose the language visitors see by default. Your Chinese and English content stays available.'):
          text('与右上角的界面语言独立。后续双语编辑另行开放。', 'Separate from the interface language. Bilingual content editing will be available later.')}</p><div className="website-options">{(['zh','en'] as const).map(l=><label key={l}><input type="radio" name="contentLanguage" checked={intent.contentLanguage===l} onChange={()=>setIntent({...intent,contentLanguage:l})}/>{l==='zh'?'中文':'English'}</label>)}</div></fieldset>
        <fieldset><legend>{text('初始模板意向', 'Initial template preference')}</legend><label className="website-template" aria-label={text('简约履历', 'Minimal resume')}><input type="radio" name="initialTemplate" checked readOnly value="minimal-resume"/><span><strong>{text('简约履历', 'Minimal resume')}</strong><span>{text('清晰文字层次与细线分区。这里只记录页面内的选择，模板应用尚未开放。', 'Clear typography and fine dividers. This is a page-only preference; applying a template is not available.')}</span></span></label></fieldset>
      </>}
      {step===2 && <>
        {(!pending||intent.name)&&<dl className="website-review"><div><dt>{text('网站名称', 'Website name')}</dt><dd>{intent.name.trim()}</dd></div><div><dt>Slug</dt><dd>{intent.slug}</dd></div><div><dt>{text('内容语言', 'Content language')}</dt><dd>{intent.contentLanguage==='zh'?'中文':'English'}</dd></div><div><dt>{text('初始模板意向', 'Initial template preference')}</dt><dd>{text('简约履历', 'Minimal resume')}</dd></div></dl>}
        <aside className="website-privacy"><h3>{text('隐私与公开范围', 'Privacy & visibility')}</h3><p>{canCreate||pending?
          (activation?text('激活会保存网站设置。你的资料仍为私人状态，之后可选择发布。',
            'Activation saves your website settings. Your content stays private until you choose to publish.'):
            text('新站点先保存为私人草稿。你可以之后选择发布。','Your new site starts as a private draft. You can choose to publish it later.')):
          text('当前没有数据写入或公开分享。未来建站应先生成私有草稿，只有经明确发布操作后才可公开；该流程仍待服务验收。请勿在此填写身份证号等敏感资料。', 'Nothing is written or shared publicly here. Future setup should start as a private draft and become public only after an explicit publish action; that workflow still needs service acceptance. Avoid entering sensitive personal data.')}</p></aside>
        <p className="website-create-note" id="website-create-note" role="status">{result?resultText[result]:pending?
          resultText.unknown:canCreate?text('请确认网站名称、Slug 和语言。','Confirm the website name, slug, and language.'):
          text('真实建站服务尚未开放。以下按钮不可用；当前选择未保存，网站未创建。', 'Real website creation is not available. The button below is disabled; your choices are not saved and no website has been created.')}</p>
      </>}
      <div className="website-guide-actions">{step>0 && <button className="dashboard-action dashboard-action-secondary" type="button" disabled={pending||sending} onClick={()=>{setStep(step-1);setResult(undefined);}}>{text('上一步', 'Back')}</button>}{step<2 ? <button className="dashboard-action dashboard-action-primary" type="submit">{text('下一步', 'Next')}</button> : <button className="dashboard-action dashboard-action-primary" type="button" disabled={!scope||sending||result==='workspace-changed'||(!canCreate&&!pending)} aria-describedby="website-create-note" onClick={()=>void create()}>{pending?text('核对原请求','Check original request'):activation?(canCreate?text('激活网站','Activate website'):text('激活网站 · 尚未开放','Activate website · Not available')):
          canCreate?text('创建网站','Create website'):text('创建网站 · 尚未开放', 'Create website · Not available')}</button>}</div>
    </form>
  </section>;
}
