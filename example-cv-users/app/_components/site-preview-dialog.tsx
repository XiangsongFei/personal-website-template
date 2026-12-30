'use client';

import {SavedPrint} from './saved-print';
import {checkProductSession} from '../../lib/editor/session-check';
import {usePreviewCapabilities} from './workspace-draft';

import {useEffect,useId,useLayoutEffect,useRef,useState,useCallback} from 'react';
import type {EditFeedback} from '../../lib/editor/bilingual-review';
import type {ContentLocale,LocalDraft} from '../../lib/editor/draft';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto';
import {defaultPreviewAppearance,type PreviewAppearance} from '../../lib/editor/preview-appearance';
import type {GuideOverrides} from '../../lib/editor/preview-model';
import {resumePreviewSource,type PublishedPreview} from '../../lib/editor/resume-preview-source';
import {parseSavedPreview,savedPreviewPath,type SavedPreviewSnapshot} from '../../lib/editor/saved-preview';
import {previewSections} from '../../lib/editor/site-text';
import {filesPath,parseCatalog,type Catalog} from '../../lib/assets/contract';
import {watchSavedPreviewChanges} from '../../lib/editor/saved-preview-change';
import type {AssetProjection} from './private-assets';
import {FullSitePreview} from './full-site-preview';
import {DashboardIcon} from './dashboard';
import {previewZooms,viewportPresets,type PreviewPreset,type PreviewSize,type PreviewZoom} from '../../lib/editor/preview-viewport';
import {PreviewAppearancePanel,PreviewCanvas,PreviewChoice,ViewportControls,presetSize} from './site-preview-controls';
import {watchAccountSession} from '../../lib/account/session-change';
import {useUiLocale} from './ui-locale';
import {reloadInvalidWorkspace,useWorkspaceAppearance} from './workspace-draft';
import {usePublicationCandidate} from './use-publication-candidate';
import './site-preview-dialog.css';

export type PreviewSource='local'|'saved'|'published';
type SavedState={state:'loading'|'unavailable'|'denied'|'no-site'|'changed'|'incomplete'}|{state:'ready';snapshot:SavedPreviewSnapshot;catalog?:Catalog};
const noPublication:PublishedPreview={state:'unavailable'};

async function fetchSaved(scope:string,signal:AbortSignal,includeAssets:boolean,product=false,owner=false):Promise<SavedState|{state:'session-changed'}>{
  const options={headers:{[workspaceScopeHeader]:scope,...(owner?{'X-Site-Preview':'private-owner'}:{})},cache:'no-store',credentials:'same-origin',redirect:'error',signal} as const;
  const reportStatus=(response:Response):SavedState|undefined=>{
    if([401,403].includes(response.status))return {state:'denied'};
    if(response.headers.get('X-Workspace-Session-Renewal')==='required')return {state:'denied'};
    if(response.status===409)return {state:response.headers.get(workspaceScopeHeader)===scope?'changed':'denied'};
    if(response.headers.get(workspaceScopeHeader)!==scope)return {state:'unavailable'};
  };
  async function readFiles():Promise<{catalog?:Catalog}|{problem:SavedState}>{
    const response=await fetch(filesPath,options);
    // A scoped denial is for the file capability. The saved text still needs
    // its own successful read and qualification confirmation below.
    if(response.status===403&&response.headers.get(workspaceScopeHeader)===scope)return {};
    const problem=reportStatus(response);
    if(problem||!response.ok)return {problem:problem??{state:'unavailable'}};
    const catalog=parseCatalog(await response.json());
    return catalog?{catalog}:{problem:{state:'incomplete'}};
  }
  try {
    if(product){
      const check=await checkProductSession(scope);
      if(check==='changed')return {state:'session-changed'};
      if(check!=='confirmed'||signal.aborted)return {state:'unavailable'};
    }
    const before=includeAssets?await readFiles():undefined;
    if(before&&'problem'in before)return before.problem;
    const response=await fetch(savedPreviewPath,options);
    const problem=reportStatus(response);
    if(problem)return problem;
    const data=await response.json() as {state?:unknown;code?:unknown;snapshot?:unknown}|null;
    if(!response.ok)return {state:data?.code==='PREVIEW_INCOMPLETE'?'incomplete':'unavailable'};
    const snapshot=data?.state==='ready'?parseSavedPreview(data.snapshot):undefined;
    if(data?.state!=='no-site'&&!snapshot)return {state:'incomplete'};
    // Reject a reply that completed after the browser session or grant changed.
    const confirmation=await fetch(savedPreviewPath,{...options,method:'HEAD'});
    const confirmProblem=reportStatus(confirmation);
    if(confirmProblem||!confirmation.ok)return confirmProblem??{state:'unavailable'};
    if(!snapshot)return {state:'no-site'};
    if(!before?.catalog)return {state:'ready',snapshot};
    const after=await readFiles();
    if('problem'in after)return after.problem;
    const current=after.catalog;
    if(!current)return {state:'ready',snapshot};
    const refs=(catalog:Catalog)=>JSON.stringify(Object.entries(catalog.references).sort());
    if(before.catalog.siteId!==snapshot.siteId||current.siteId!==snapshot.siteId||
      before.catalog.revision!==current.revision||refs(before.catalog)!==refs(current))return {state:'changed'};
    return {state:'ready',snapshot,catalog:current};
  } catch {return {state:'unavailable'};}
}

export function SitePreviewDialog({draft,scope,dirty,guides,modified,showExamples,savedEnabled,panel,appearance,onAppearance,onClose,
  published=noPublication,assets,publicationCandidate=false,initialSource='local',exampleSaved}:{
  draft:LocalDraft;scope:string;dirty:boolean;guides:GuideOverrides;modified:readonly EditFeedback[];showExamples:boolean;savedEnabled:boolean;
  panel:'preview'|'appearance';appearance:PreviewAppearance;onAppearance:(value:PreviewAppearance)=>void;onClose:()=>void;
  initialSource?:PreviewSource;exampleSaved?:SavedPreviewSnapshot;published?:PublishedPreview;assets?:AssetProjection;publicationCandidate?:boolean;
}){
  const {locale:ui}=useUiLocale();
  const text=(zh:string,en:string)=>ui==='zh'?zh:en;
  const heading=useId();
  const modal=useRef<HTMLDialogElement>(null);
  const settings=panel==='appearance';
  const [, , appearancePersistence]=useWorkspaceAppearance();
  const appearanceAction=settings?appearancePersistence:undefined;
  const reloadAppearance=appearanceAction?.phase==='failure'||appearanceAction?.phase==='conflict';
  const appearanceStatus=appearanceAction&&({
    loading:text('正在读取已保存外观。','Reading saved appearance.'),
    ready:appearanceAction.dirty?text('外观有未保存的更改。','Appearance has unsaved changes.'):
      text('已同步网站草稿外观。','Draft appearance is up to date.'),
    saving:text('正在核对外观保存。','Checking appearance save.'),
    unknown:text('保存结果待核对。','The save result is unconfirmed.'),
    conflict:text('外观版本已变化。请重新读取。','Appearance changed. Read the latest version.'),
    failure:text('外观暂时不可用。','Appearance is temporarily unavailable.'),
  })[appearanceAction.phase];
  const [source,setSource]=useState<PreviewSource>(initialSource);
  const [language,setLanguage]=useState<ContentLocale>(ui);
  const [preset,setPreset]=useState<PreviewPreset>('desktop');
  const [size,setSize]=useState<PreviewSize>(viewportPresets.desktop);
  const attachDialog=useCallback((node:HTMLDialogElement|null)=>{
    modal.current=node;
    if(!node||initialSource!=='saved')return;
    const initial=window.innerWidth<640?'mobile':window.innerWidth<1024?'tablet':'desktop';
    setPreset(initial);
    setSize(viewportPresets[initial]);
  },[initialSource]);
  const [zoom,setZoom]=useState<PreviewZoom>('fit');
  function selectPreset(next:PreviewPreset){
    setPreset(next);
    setSize(presetSize(next,size));
  }
  function setCustomSize(next:PreviewSize){
    setPreset('custom');
    setSize(next);
  }
  const [guidance,setGuidance]=useState(showExamples);
  const [appearanceOpen,setAppearanceOpen]=useState(false);
  const [request,setRequest]=useState(0);
  const [covered,setCovered]=useState(false);
  const [sessionChanged,setSessionChanged]=useState(false);
  const live=usePublicationCandidate(scope,!covered&&!sessionChanged&&source==='published',publicationCandidate);
  const refreshPublication=live.reload;
  const publication=publicationCandidate
    ?live.read.state==='ready'?live.read.data.preview:live.read.state==='denied'?{state:'denied'} as const:noPublication
    :published;
  const [saved,setSaved]=useState<SavedState>({state:'loading'});
  const includeAssets=assets?.mode==='real';
  const product=usePreviewCapabilities().productText;
  const owner=usePreviewCapabilities().textRehearsal==='owner';
  useLayoutEffect(()=>{
    const dialog=modal.current;
    const origin=document.activeElement;
    const root=document.documentElement;
    root.style.setProperty('--site-preview-scrollbar-gap',Math.max(0,innerWidth-root.clientWidth)+'px');
    dialog?.showModal();
    return ()=>{
      dialog?.close();
      root.style.removeProperty('--site-preview-scrollbar-gap');
      if(origin instanceof HTMLElement&&origin.isConnected)origin.focus({preventScroll:true});
    };
  },[]);
  useEffect(()=>watchAccountSession(()=>{
    setSaved({state:'loading'});
    setSessionChanged(true);
    reloadInvalidWorkspace();
  }),[]);
  useEffect(()=>{
    const changed=()=>{
      const hidden=document.visibilityState==='hidden';
      setSaved({state:'loading'});
      setCovered(hidden);
      if(!hidden){
        setRequest(value=>value+1);
        if(publicationCandidate)refreshPublication();
      }
    };
    document.addEventListener('visibilitychange',changed);
    return ()=>document.removeEventListener('visibilitychange',changed);
  },[publicationCandidate,refreshPublication]);
  useEffect(()=>{
    if(source!=='saved'||exampleSaved||!savedEnabled||covered||sessionChanged)return;
    const controller=new AbortController();
    const deadline=AbortSignal.timeout(30_000);
    const signal=AbortSignal.any([controller.signal,deadline]);
    const stop=watchSavedPreviewChanges(scope,includeAssets,kind=>{
      controller.abort();
      if(kind==='text'){
        setSaved({state:'loading'});
        setRequest(value=>value+1);
      }else setSaved({state:'changed'});
    });
    void fetchSaved(scope,signal,includeAssets,product,owner).then(value=>{
      if(controller.signal.aborted)return;
      if(value.state==='session-changed'){
        setSaved({state:'loading'});
        setSessionChanged(true);
        reloadInvalidWorkspace();
        return;
      }
      setSaved(value);
    });
    return ()=>{controller.abort();stop();};
  },[source,savedEnabled,covered,sessionChanged,scope,request,includeAssets,exampleSaved,product,owner]);

  function select(next:PreviewSource){
    if(publicationCandidate&&next==='published')live.reload();
    setSaved({state:'loading'});
    setSource(next);
  }

  const savedSnapshot=exampleSaved??(savedEnabled&&saved.state==='ready'?saved.snapshot:undefined);
  const mapped=sessionChanged||covered?undefined:source==='local'
    ?resumePreviewSource({kind:'local',draft,guides,showExamples:guidance},language)
    :source==='saved'
      ?savedSnapshot?resumePreviewSource({kind:'saved',snapshot:savedSnapshot},language):undefined
      :resumePreviewSource({kind:'published',publication},language);
  const local=source==='local';
  const previewAssets=local?assets:source==='saved'&&saved.state==='ready'&&saved.catalog?
    {mode:'real' as const,scope,catalog:saved.catalog}:undefined;
  const message=sessionChanged?text('账户会话已更改。请关闭预览并重新进入工作台。','The account session changed. Close the preview and open the workspace again.'):
    covered?text('预览已隐藏','Preview hidden'):
      source==='saved'?(exampleSaved?text('已保存的示例草稿','Saved example draft'):!savedEnabled?text('已保存草稿读取尚未开放。','Saved drafts are unavailable.'):({
        loading:text('正在核对本站的已保存内容。','Verifying the saved draft for this website.'),
        unavailable:text('暂时无法读取已保存草稿。','The saved draft is unavailable.'),
        denied:text('当前会话或业务资格无法读取已保存草稿。','This session is not authorized to read the saved draft.'),
        'no-site':text('当前账户没有可读取的站点。','This account has no readable website.'),
        changed:text('草稿或文件引用版本发生变化，请重新读取。','The draft or its file references changed. Read it again.'),
        incomplete:text('缺少完整的已保存栏目，无法展示全站草稿。','Some saved sections are missing. A full draft cannot be displayed.'),
        ready:text('已确认保存的私人草稿','Confirmed private saved draft'),
      }[saved.state])):
        source==='published'?(publicationCandidate&&live.read.state==='loading'?
          text('正在读取当前发布版本。','Reading the current published revision.'):({
          unavailable:text('已发布快照读取尚未开放。','Published snapshots are unavailable.'),
          denied:text('当前账户无权查看已发布快照。','This account cannot read the published snapshot.'),
          unpublished:exampleSaved?text('示例网站尚未发布。','The example website has not been published.'):text('此站点尚未发布。','This website has not been published.'),
          withdrawn:exampleSaved?text('示例网站已撤回。','The example publication was withdrawn.'):text('此站点已撤回发布。','This website publication was withdrawn.'),
          ready:mapped&&'revision'in mapped?(exampleSaved?text('示例发布版本 ','Example publication revision '):text('已发布版本 ', 'Published revision '))+mapped.revision+text(' · 内部快照',' · Internal snapshot'):
            text('发布快照内容不完整。','The published snapshot is incomplete.'),
        }[publication.state])):
          (dirty?text('当前草稿含未保存修改','Current draft includes unsaved changes'):text('当前编辑器草稿','Current editor draft'));
  return <dialog ref={attachDialog} className="site-preview-dialog" data-preview-panel={panel} aria-labelledby={heading}
    onCancel={event=>{event.preventDefault();onClose();}}>
    <div className="site-preview-header">
      <h2 id={heading}>{settings?text('网站设置','Website settings'):text('完整网站预览','Full website preview')}</h2>
      <button type="button" className="site-preview-control site-preview-close" onClick={onClose}>
        {settings?text('关闭设置','Close settings'):text('关闭预览','Close preview')}<DashboardIcon kind="close"/>
      </button>
    </div>
    <div className="site-preview-toolbar">
      {!settings&&<div><PreviewChoice label={text('来源','Source')} value={source} values={['local','saved','published']} onChange={select}
        names={{local:text('当前草稿','Current draft'),saved:text('已保存草稿','Saved draft'),published:text('已发布快照','Published snapshot')}}/></div>}
      <div><ViewportControls preset={preset} size={size} onPreset={selectPreset} onSize={setCustomSize} text={text}/></div>
      <div><PreviewChoice label={text('内容语言','Content language')} value={language} values={['zh','en']} onChange={setLanguage}
        names={{zh:'中文',en:'English'}}/></div>
      <div><PreviewChoice label={text('缩放','Zoom')} value={zoom} values={previewZooms} onChange={setZoom}
        names={{fit:text('适应窗口','Fit'),100:'100%',85:'85%',70:'70%'}}/></div>
      <div>
        {local&&<label className="site-preview-example"><input type="checkbox" checked={guidance} onChange={e=>setGuidance(e.target.checked)}/>
          {text('显示填写示例','Show examples')}</label>}
        {!settings&&<button type="button" className="site-preview-control site-preview-appearance-toggle" aria-expanded={appearanceOpen}
          onClick={()=>setAppearanceOpen(value=>!value)}><DashboardIcon kind="settings"/>{text('网站外观','Appearance')}</button>}
      </div>
    </div>
    <div className="site-preview-status">
      <p role="status">{settings&&!covered&&!sessionChanged?(appearanceStatus??
        text('实时预览 · 外观仅应用于当前工作台','Live preview · Appearance applies in this workspace')):message}</p>
      {appearanceAction&&!covered&&!sessionChanged&&<button type="button" className="site-preview-retry"
        disabled={!reloadAppearance&&(appearanceAction.phase==='loading'||appearanceAction.phase==='saving'||
          (!appearanceAction.dirty&&!appearanceAction.hasAttempt))}
        onClick={()=>void (reloadAppearance?appearanceAction.refresh():appearanceAction.save())}>
        {reloadAppearance?text('重新读取','Read again'):appearanceAction.hasAttempt?
          text('核对保存结果','Check save status'):text('保存外观','Save appearance')}
      </button>}
      {source==='saved'&&!exampleSaved&&savedEnabled&&!sessionChanged&&!covered&&saved.state!=='loading'&&<button type="button"
        className="site-preview-retry" onClick={()=>{setSaved({state:'loading'});setRequest(n=>n+1);}}>
        {text('重新读取','Read again')}</button>}
      {!settings&&product&&source==='saved'&&savedEnabled&&!exampleSaved&&!covered&&!sessionChanged&&
        (saved.state==='ready'?<SavedPrint catalog={saved.catalog} key={language+':'+request} scope={scope} snapshot={saved.snapshot}
          language={language} hidden={appearance.hidden} dirty={dirty} hasSettings={!!owner}/>:
          saved.state==='no-site'?<span>{text('还没有可打印的已保存资料。','There is no saved résumé to print yet.')}</span>:null)}
      {mapped?.revisions&&<details className="site-preview-revisions">
        <summary>{text('栏目版本','Section revisions')}</summary>
        <dl>{Object.entries(mapped.revisions).map(([key,value])=><div key={key}>
          <dt>{key==='links'?text('公开链接','Public links'):key==='site-text'?text('网站文字','Website text'):
            previewSections[key as keyof typeof previewSections][ui==='zh'?0:1]}</dt><dd>{value}</dd></div>)}</dl>
      </details>}
    </div>
    <div className="site-preview-body">
      {(settings||appearanceOpen)&&<PreviewAppearancePanel appearance={appearance} onAppearance={onAppearance}
        published={source==='published'} text={text} showNotice={!settings}/>}
      <PreviewCanvas size={size} zoom={zoom} text={text}>
        {mapped&&<FullSitePreview key={source} preview={mapped.preview} module="profile" locale={language} onLocaleChange={setLanguage}
          fullSite snapshot={!local} assets={previewAssets} appearance={source==='published'?defaultPreviewAppearance:appearance}
          modified={local?modified:undefined} showExamples={local&&guidance}/>}
      </PreviewCanvas>
    </div>
  </dialog>;
}
