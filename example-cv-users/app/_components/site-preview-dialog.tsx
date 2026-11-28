'use client';

import {useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import type {EditFeedback} from '../../lib/editor/bilingual-review';
import type {ContentLocale,LocalDraft} from '../../lib/editor/draft';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto';
import {defaultPreviewAppearance,optionalPreviewSections,previewFonts,previewLayouts,previewPalettes,type PreviewAppearance} from '../../lib/editor/preview-appearance';
import type {GuideOverrides} from '../../lib/editor/preview-model';
import {resumePreviewSource,type PublishedPreview} from '../../lib/editor/resume-preview-source';
import {parseSavedPreview,savedPreviewPath,type SavedPreviewSnapshot} from '../../lib/editor/saved-preview';
import {previewSections} from '../../lib/editor/site-text';
import {FullSitePreview} from './full-site-preview';
import {watchAccountSession} from '../../lib/account/session-change';
import {useUiLocale} from './ui-locale';
import {reloadInvalidWorkspace} from './workspace-draft';
import './site-preview-dialog.css';

export type PreviewPanel='preview'|'appearance';
type Source='local'|'saved'|'published';
type SavedState={state:'loading'|'unavailable'|'denied'|'no-site'|'changed'|'incomplete'}|{state:'ready';snapshot:SavedPreviewSnapshot};
const noPublication:PublishedPreview={state:'unavailable'};

async function fetchSaved(scope:string,signal:AbortSignal):Promise<SavedState>{
  const options={headers:{[workspaceScopeHeader]:scope},cache:'no-store',credentials:'same-origin',redirect:'error',signal} as const;
  const reportStatus=(response:Response):SavedState|undefined=>{
    if([401,403].includes(response.status))return {state:'denied'};
    if(response.headers.get('X-Workspace-Session-Renewal')==='required')return {state:'denied'};
    if(response.status===409)return {state:response.headers.get(workspaceScopeHeader)===scope?'changed':'denied'};
    if(response.headers.get(workspaceScopeHeader)!==scope)return {state:'unavailable'};
  };
  try {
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
    return snapshot?{state:'ready',snapshot}:{state:'no-site'};
  } catch {return {state:'unavailable'};}
}

function Choice<T extends string>({label,value,values,names,onChange}:{
  label:string;value:T;values:readonly T[];names:Record<T,string>;onChange:(value:T)=>void;
}){
  return <label className="site-preview-choice">{label}<select aria-label={label} value={value} onChange={e=>onChange(e.target.value as T)}>
    {values.map(option=><option key={option} value={option}>{names[option]}</option>)}
  </select></label>;
}

export function SitePreviewDialog({draft,scope,dirty,guides,modified,showExamples,savedEnabled,panel,appearance,onAppearance,onClose,
  published=noPublication}:{
  draft:LocalDraft;scope:string;dirty:boolean;guides:GuideOverrides;modified:readonly EditFeedback[];showExamples:boolean;savedEnabled:boolean;
  panel:PreviewPanel;appearance:PreviewAppearance;onAppearance:(value:PreviewAppearance)=>void;onClose:()=>void;
  published?:PublishedPreview;
}){
  const {locale:ui}=useUiLocale();
  const text=(zh:string,en:string)=>ui==='zh'?zh:en;
  const heading=useId();
  const modal=useRef<HTMLDialogElement>(null);
  const [source,setSource]=useState<Source>('local');
  const [language,setLanguage]=useState<ContentLocale>(ui);
  const [device,setDevice]=useState<'desktop'|'mobile'>('desktop');
  const [zoom,setZoom]=useState<'100'|'85'|'70'>('100');
  const [guidance,setGuidance]=useState(showExamples);
  const [appearanceOpen,setAppearanceOpen]=useState(panel==='appearance');
  const [request,setRequest]=useState(0);
  const [covered,setCovered]=useState(false);
  const [sessionChanged,setSessionChanged]=useState(false);
  const [saved,setSaved]=useState<SavedState>({state:'loading'});
  useLayoutEffect(()=>{
    const dialog=modal.current;
    const origin=document.activeElement;
    dialog?.showModal();
    return ()=>{
      dialog?.close();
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
      if(!hidden)setRequest(value=>value+1);
    };
    document.addEventListener('visibilitychange',changed);
    return ()=>document.removeEventListener('visibilitychange',changed);
  },[]);
  useEffect(()=>{
    if(source!=='saved'||!savedEnabled||covered||sessionChanged)return;
    const controller=new AbortController();
    const deadline=AbortSignal.timeout(30_000);
    const signal=AbortSignal.any([controller.signal,deadline]);
    void fetchSaved(scope,signal).then(value=>{if(!controller.signal.aborted)setSaved(value);});
    return ()=>controller.abort();
  },[source,savedEnabled,covered,sessionChanged,scope,request]);

  function select(next:Source){
    setSaved({state:'loading'});
    setSource(next);
  }

  const mapped=sessionChanged||covered?undefined:source==='local'
    ?resumePreviewSource({kind:'local',draft,guides,showExamples:guidance},language)
    :source==='saved'
      ?savedEnabled&&saved.state==='ready'?resumePreviewSource({kind:'saved',snapshot:saved.snapshot},language):undefined
      :resumePreviewSource({kind:'published',publication:published},language);
  const local=source==='local';
  const message=sessionChanged?text('账户会话已更改。请关闭预览并重新进入工作台。','The account session changed. Close the preview and open the workspace again.'):
    covered?text('预览已隐藏','Preview hidden'):
      source==='saved'?(!savedEnabled?text('已保存草稿读取尚未开放。','Saved drafts are unavailable.'):({
        loading:text('正在核对本站的已保存内容。','Verifying the saved draft for this website.'),
        unavailable:text('暂时无法读取已保存草稿。','The saved draft is unavailable.'),
        denied:text('当前会话或业务资格无法读取已保存草稿。','This session is not authorized to read the saved draft.'),
        'no-site':text('当前账户没有可读取的站点。','This account has no readable website.'),
        changed:text('读取期间草稿版本发生变化，请重新读取。','The saved draft changed during verification. Read it again.'),
        incomplete:text('缺少完整的已保存栏目，无法展示全站草稿。','Some saved sections are missing. A full draft cannot be displayed.'),
        ready:text('已确认保存的私人草稿','Confirmed private saved draft'),
      }[saved.state])):
        source==='published'?({
          unavailable:text('已发布快照读取尚未开放。','Published snapshots are unavailable.'),
          denied:text('当前账户无权查看已发布快照。','This account cannot read the published snapshot.'),
          unpublished:text('此站点尚未发布。','This website has not been published.'),
          withdrawn:text('此站点已撤回发布。','This website publication was withdrawn.'),
          ready:mapped&&'revision'in mapped?text('已发布版本 '+mapped.revision,'Published revision '+mapped.revision):
            text('发布快照内容不完整。','The published snapshot is incomplete.'),
        }[published.state]):
          (dirty?text('当前草稿含未保存修改','Current draft includes unsaved changes'):text('当前编辑器草稿','Current editor draft'));
  return <dialog ref={modal} className="site-preview-dialog" aria-labelledby={heading}
    onCancel={event=>{event.preventDefault();onClose();}}>
    <div className="site-preview-header">
      <h2 id={heading}>{text('完整网站预览','Full website preview')}</h2>
      <button type="button" className="dashboard-action dashboard-action-text" onClick={onClose}>{text('关闭预览','Close preview')}</button>
    </div>
    <div className="site-preview-toolbar">
      <Choice label={text('来源','Source')} value={source} values={['local','saved','published']} onChange={select}
        names={{local:text('当前草稿','Current draft'),saved:text('已保存草稿','Saved draft'),published:text('已发布快照','Published snapshot')}}/>
      <Choice label={text('设备','Device')} value={device} values={['desktop','mobile']} onChange={setDevice}
        names={{desktop:text('桌面','Desktop'),mobile:text('移动端','Mobile')}}/>
      <Choice label={text('内容语言','Content language')} value={language} values={['zh','en']} onChange={setLanguage}
        names={{zh:'中文',en:'English'}}/>
      <Choice label={text('缩放','Zoom')} value={zoom} values={['100','85','70']} onChange={setZoom}
        names={{100:'100%',85:'85%',70:'70%'}}/>
      {local&&<label className="site-preview-example"><input type="checkbox" checked={guidance} onChange={e=>setGuidance(e.target.checked)}/>
        {text('显示填写示例','Show examples')}</label>}
      <button type="button" className="dashboard-action dashboard-action-text" aria-expanded={appearanceOpen}
        onClick={()=>setAppearanceOpen(value=>!value)}>{text('网站外观','Appearance')}</button>
    </div>
    <div className="site-preview-status">
      <p role="status">{message}</p>
      {source==='saved'&&savedEnabled&&!sessionChanged&&!covered&&saved.state!=='loading'&&<button type="button"
        className="dashboard-action dashboard-action-text" onClick={()=>{setSaved({state:'loading'});setRequest(n=>n+1);}}>
        {text('重新读取','Read again')}</button>}
      {mapped?.revisions&&<details className="site-preview-revisions">
        <summary>{text('栏目版本','Section revisions')}</summary>
        <dl>{Object.entries(mapped.revisions).map(([key,value])=><div key={key}>
          <dt>{key==='links'?text('公开链接','Public links'):key==='site-text'?text('网站文字','Website text'):
            previewSections[key as keyof typeof previewSections][ui==='zh'?0:1]}</dt><dd>{value}</dd></div>)}</dl>
      </details>}
    </div>
    <div className="site-preview-body">
      {appearanceOpen&&<aside className="site-preview-appearance" aria-label={text('网站外观','Website appearance')}>
        <p>{source==='published'?text('发布快照使用发布时的外观。','Published snapshots retain their published appearance.'):
          text('外观仅用于本次预览。','Appearance changes apply to this preview.')}</p>
        <fieldset disabled={source==='published'}>
          <Choice label={text('配色','Palette')} value={appearance.palette} values={previewPalettes} onChange={palette=>onAppearance({...appearance,palette})}
            names={{default:text('默认','Default'),evergreen:text('常青','Evergreen'),indigo:text('靛蓝','Indigo')}}/>
          <Choice label={text('字体','Font')} value={appearance.font} values={previewFonts} onChange={font=>onAppearance({...appearance,font})}
            names={{default:text('默认无衬线','Default sans'),reading:text('阅读衬线','Reading serif')}}/>
          <Choice label={text('排版','Layout')} value={appearance.layout} values={previewLayouts} onChange={layout=>onAppearance({...appearance,layout})}
            names={{default:text('标准','Standard'),compact:text('紧凑','Compact')}}/>
          <fieldset className="site-preview-visibility"><legend>{text('显示栏目','Visible sections')}</legend>
            {optionalPreviewSections.map(section=><label key={section}><input type="checkbox" checked={!appearance.hidden.includes(section)}
              onChange={e=>onAppearance({...appearance,hidden:e.target.checked?appearance.hidden.filter(item=>item!==section):[...appearance.hidden,section]})}/>
              {previewSections[section][ui==='zh'?0:1]}</label>)}
          </fieldset>
          <button type="button" className="dashboard-action dashboard-action-text" onClick={()=>onAppearance(defaultPreviewAppearance)}>
            {text('恢复默认外观','Restore default appearance')}</button>
        </fieldset>
      </aside>}
      <div className="site-preview-stage" data-device={device}>
        {mapped&&<FullSitePreview key={source} preview={mapped.preview} module="profile" locale={language} onLocaleChange={setLanguage}
          device={device} zoom={Number(zoom)/100} appearance={source==='published'?defaultPreviewAppearance:appearance}
          modified={local?modified:undefined} showExamples={local&&guidance}/>}
      </div>
    </div>
  </dialog>;
}
