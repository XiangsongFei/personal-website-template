'use client';

import {useEffect,useLayoutEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {
  emptyDraft, INTRODUCTION_LIMIT,
  profileLocalized, profileShared, validIntroduction, type ContentLocale,
  type EditorModule, type LocalDraft,
} from '../../lib/editor/draft';
import {EducationEditor} from './education-editor';
import {ExperienceEditor} from './experience-editor';
import {AssetNotice,AssetSlot,FileExperienceControls,useAssetWorkspace} from './private-assets';
import {experienceProjectIds} from '../../lib/assets/local-experience';
import {ProjectsEditor} from './projects-editor';
import {useProjectMethodPairs} from './use-project-method-pairs';
import {SkillsEditor} from './skills-editor';
import {AwardsEditor} from './awards-editor';
import {ContactEditor} from './contact-editor';
import {SiteLinksEditor} from './site-links-editor';
import {SiteTextEditor, SiteTextField} from './site-text-editor';
import {RecordField} from './repeatable-editor';
import {FieldMatrix, PairedField} from './paired-field';
import {AiEditorContext} from './ai-editor';
import {InlineTranslation} from './inline-translation';
import {TranslationSettings} from './translation-settings';
import type {EditFeedback} from '../../lib/editor/bilingual-review';
import {DashboardShell, UnsavedDot} from './dashboard';
import {FullSitePreview} from './full-site-preview';
import {useUiLocale} from './ui-locale';
import {FieldFeedbackContext} from './field-feedback';
import {isTextSection} from '../../lib/editor/resume-text';
import {flushDraftRecovery,reloadInvalidWorkspace,usePreviewCapabilities,useWorkspaceAppearance,useWorkspaceDraft} from './workspace-draft';
import {watchAccountSession} from '../../lib/account/session-change';
import {SitePreviewDialog,type PreviewSource} from './site-preview-dialog';
import type {PreviewPanel} from '../../lib/context';
import {PublicationWorkspace} from './publication-workspace';
import {usePublicationCandidate} from './use-publication-candidate';
import {exampleDraft,examplePreview,initialExample,type ExamplePublication} from '../../lib/publication/model';
import {DraftDeletionScope} from './confirm-draft-deletion';
import {mountEditorSections, selectEditorSection} from './editor-section-history';
import {resumePreviewSource} from '../../lib/editor/resume-preview-source';
import {customSectionTitle, sectionTitleField, type SiteTextDraft} from '../../lib/editor/site-text';

type WorkspaceMode = 'split' | 'edit' | 'preview';

function EditorModeSwitcher<Choice extends string>({options, selected, select, label, dirty = []}: {
  options: readonly [Choice, string][]; selected: string; select: (value: Choice) => void; label: string; dirty?: readonly EditorModule[];
}) {
  return <div className="editor-switch" role="group" aria-label={label}>
    {options.map(([key, caption]) => <button key={key} className="dashboard-action dashboard-action-text" type="button" data-view-option={key}
      aria-pressed={selected === key} onClick={() => select(key)}>{caption}{dirty.some(module => module === key) && <UnsavedDot/>}</button>)}
  </div>;
}

function EditorPanel({children, subNavigation, mode, module, dirtyModules, titles, hasCustomNames, canUndo, cancel, setFocused, saveAction, saveMessages, reauthenticate}: {
  children: ReactNode; subNavigation?: ReactNode; mode: WorkspaceMode; module: EditorModule; dirtyModules: readonly EditorModule[];
  titles: Record<EditorModule, string>; hasCustomNames: boolean;
  saveAction?: {label: string; run: () => void; enabled: boolean}; saveMessages: readonly string[]; reauthenticate?:()=>void;
  canUndo: boolean; cancel: () => void; setFocused: (field?: EditFeedback) => void;
}) {
  const {locale} = useUiLocale();
  const text = (zh: string, en: string) => locale === 'zh' ? zh : en;
  const body = useRef<HTMLDivElement>(null);
  const pointerField = useRef<HTMLElement|null>(null);
  const tabbing = useRef(false);
  const names = dirtyModules.map(key => titles[key]);
  const separator = locale === 'zh' ? '、' : ', ';
  const concise = names.slice(0, 3).join(separator);
  const remaining = names.length > 3 ? text('，共 ' + names.length + ' 个栏目', ' (' + names.length + ' sections)') : '';
  const summary = names.length ? text('未保存：', 'Unsaved: ') + concise + remaining : text('暂无修改', 'No changes');
  const revealField = (event: {target: EventTarget;nativeEvent: Event}) => {
    if (!(event.target instanceof HTMLElement) || !event.nativeEvent.isTrusted) return;
    const {editField: field, editLocale: locale, editItem: item} = event.target.dataset;
    if (field && (locale === 'zh' || locale === 'en' || locale === 'shared')) {
      const owner=event.target.closest<HTMLElement>('[data-edit-owner]')?.dataset.editOwner;
      setFocused({module:owner==='site-text'||owner==='profile'?owner:module, field, locale, item});
    }
  };
  useEffect(()=>{
    let frame=0;
    function onKey(event:KeyboardEvent) {
      if(event.key!=='Tab'||!event.isTrusted)return;
      tabbing.current=true;
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>{tabbing.current=false;});
    }
    document.addEventListener('keydown',onKey,true);
    return ()=>{document.removeEventListener('keydown',onKey,true);cancelAnimationFrame(frame);};
  },[]);
  useLayoutEffect(() => { if (body.current) body.current.scrollTop = 0; }, [module]);
  return <section className="editor-pane" data-mode={mode} aria-label={text('内容编辑', 'Edit content')}>
    <DraftDeletionScope key={module} actions={<>
      <div className="editor-change-summary">
        <p role="status" data-dirty={!!names.length} className={hasCustomNames ? 'dashboard-custom-label' : undefined}
          title={hasCustomNames ? names.join(separator) : undefined}>{summary}</p>
        {saveMessages.map(message => <p key={message} role="status">{message}</p>)}
        {reauthenticate && <button type="button" className="dashboard-action dashboard-action-text"
          onClick={reauthenticate}>{text('重新登录','Sign in again')}</button>}
        {remaining && <details className="editor-change-details" key={module}>
          <summary>{text('查看全部', 'Show all')}</summary>
          <ul>{dirtyModules.map(key => <li key={key}>{titles[key]}</li>)}</ul>
        </details>}
      </div>
      <div className="editor-action-buttons">
        <button className="dashboard-action dashboard-action-text" type="button" onClick={cancel} disabled={!canUndo}>{text('撤销修改', 'Undo changes')}</button>
        <button type="button" className="editor-save dashboard-action dashboard-action-secondary"
          disabled={!saveAction?.enabled} onClick={saveAction?.run}>{saveAction?.label ?? text('保存草稿', 'Save draft')}</button>
      </div>
    </>}>
      {subNavigation}
      {/* Input bubbles so preview focus cannot reset the control before React processes its edit. */}
      <div className="editor-pane-body" ref={body}><div className="editor-form-grid"
        onPointerDownCapture={event=>{
          const target=event.target;
          if(!(target instanceof HTMLElement))return;
          const control=target.closest<HTMLElement>('[data-edit-field]')??target.closest('label')?.control??null;
          pointerField.current=control;
          requestAnimationFrame(()=>{if(pointerField.current===control)pointerField.current=null;});
        }}
        onFocusCapture={event=>{if(tabbing.current||event.target===pointerField.current)revealField(event);}}
        onClickCapture={revealField} onInput={revealField} onBlurCapture={event => {
        if (event.target.dataset.editField) setFocused();
      }}>{children}</div></div>
    </DraftDeletionScope>
  </section>;
}

function TextEditGate({disabled,children}: {disabled:boolean;children:ReactNode}) {
  return disabled ? <fieldset disabled style={{display:'contents'}}>{children}</fieldset> : <>{children}</>;
}

export function ResumeEditor({initialDraft=emptyDraft,introductionEnabled=false,resumeTextEnabled=false,initialPreview,privateAssets=false,fileExperience=false,publicationCandidate=false,publicationExample=false,fullPublication=false,ownerPublication}: {
  initialDraft?:LocalDraft;introductionEnabled?:boolean;resumeTextEnabled?:boolean;initialPreview?:PreviewPanel;privateAssets?:boolean;fileExperience?:boolean;publicationCandidate?:boolean;publicationExample?:boolean; fullPublication?:boolean; ownerPublication?:{siteId?:string;history:boolean};
}) {
  const {locale} = useUiLocale();
  const text = (zh: string, en: string) => locale === 'zh' ? zh : en;
  const {productText:product,textRehearsal}=usePreviewCapabilities();
  const sessionNotice=product
    ? text('暂时无法核对登录状态。请保留本页，检查网络后重试。','Could not verify your session. Keep this page open, check your connection and try again.')
    : text('请在另一个标签页打开工作台以续期，然后返回本页重试。','Open the dashboard in another tab to renew your session, then return here to retry.');
  const [module, setModule] = useState<EditorModule>('profile');
  const [previewLocale, setPreviewLocale] = useState<ContentLocale>('zh');
  const [showExamples, setShowExamples] = useState(true);
  const [previewPanel,setPreviewPanel]=useState<PreviewPanel|undefined>(initialPreview==='appearance'?undefined:initialPreview);
  const [publicationPreview,setPublicationPreview]=useState<PreviewSource>();
  // Vinext keeps the editor mounted on query-only navigation. Synchronize the
  // trusted owner route transition without replacing the editor's draft state.
  const ownerPublicationOpen=!!ownerPublication;
  const previousOwnerPublication=useRef(ownerPublicationOpen);
  useEffect(()=>{
    if(previousOwnerPublication.current===ownerPublicationOpen)return;
    previousOwnerPublication.current=ownerPublicationOpen;
    setPublicationPreview(undefined);
    setPreviewPanel(ownerPublicationOpen?'publication':undefined);
  },[ownerPublicationOpen]);
  const [scopedExample,setScopedExample]=useState<{scope:string;value:ExamplePublication}>();
  const previewSessionChanged=useRef(false);
  const [appearance,setAppearance]=useWorkspaceAppearance();
  const [choice, setMode] = useState<Exclude<WorkspaceMode, 'split'>>('edit');
  const [wide, setWide] = useState(false);
  const workspace = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState<{page:EditorModule;field:EditFeedback}>();
  function setFocused(field?:EditFeedback) {
    setFocus(field?{page:module,field}:undefined);
    if(field&&field.locale!=='shared')setPreviewLocale(field.locale);
  }
  const focused=focus?.page===module?focus.field:undefined;
  const mode = wide ? 'split' : choice;
  const {scope, draft, recoveryEnabled, checkpoint, update: setDraft, undo, pageDirty, pageOwners, guideOverrides, dirtyModules, modified, fields, siteTextFields, siteTextReady,
    profileCopyFields, profileCopyPersistence, siteTextPersistence, persistence, textPersistence, aiSnapshot, aiBaseline, applyAi} =
    useWorkspaceDraft(initialDraft, module, introductionEnabled, resumeTextEnabled);
  const recovering=recoveryEnabled&&checkpoint==='waiting';
  const methodPairs=useProjectMethodPairs(scope,module==='projects',draft.projects,textPersistence.state?.snapshot);
  const pairSave=methodPairs.persistence;
  const publicationOpen=previewPanel==='publication';
  const allowExample=publicationExample&&!publicationCandidate;
  const publication=usePublicationCandidate(scope??'',publicationOpen,!!scope&&publicationCandidate);
  const example=scopedExample&&scopedExample.scope===scope?scopedExample.value:initialExample;
  const previewExample=publicationOpen&&allowExample&&publicationPreview?example:undefined;
  const reloadPublication=publication.reload;
  function openPreview(panel:PreviewPanel){
    if(previewSessionChanged.current)return reloadInvalidWorkspace();
    if (panel==='publication' && publicationCandidate) reloadPublication();
    setPublicationPreview(undefined);
    setPreviewPanel(panel);
  }
  const assets=useAssetWorkspace(scope,privateAssets,fileExperience,experienceProjectIds(draft.projects));
  const intro = introductionEnabled && module === 'introduction' ? persistence.state : undefined;
  const readiness = intro?.state;
  const outcome = intro?.state === 'ready' ? intro.outcome : undefined;
  const pending = intro?.state === 'ready' && !!(intro.attempt||intro.pending);
  const retryUnsent = intro?.state === 'ready' && intro.retryUnsent;
  const saveAction = intro?.state === 'ready' ? {
    label: pending && !retryUnsent && outcome !== 'saving' ? text('核对保存结果', 'Check save status') : text('保存草稿', 'Save draft'),
    run: () => void persistence.save(),
    enabled: outcome !== 'saving' && outcome !== 'conflict' && outcome !== 'advanced' &&
      (pending || (dirtyModules.includes('introduction') && Object.values(draft.introduction).every(validIntroduction))),
  } : readiness === 'read-error' || readiness === 'session-expiring' ? {
    label: text('重新读取', 'Retry read'), run: () => void persistence.refresh(), enabled: true,
  } : undefined;
  // A receipt covers the submitted values. The user can keep editing while it arrives.
  function savedMessage(zh:string,en:string,unsaved:boolean) {
    return unsaved ? text(zh+'，后续修改尚未保存。',en+'. Later edits are still unsaved.') : text(zh+'。',en+'.');
  }
  // A denial can have multiple causes. The editor cannot infer grant expiry.
  function deniedMessage(unsaved:boolean) {
    if(recoveryEnabled)return text('当前权限不可用。尚未确认保存，可重新登录后检查。','Access is unavailable. Saving is unconfirmed. Sign in again to check.');
    if(unsaved)return text('当前权限无法访问此草稿。保存未确认。请先复制修改，再重新登录核对。',
      'You can’t access this draft. Saving is unconfirmed. Copy your edits before signing in again to check.');
    return text('当前权限无法访问此草稿。', 'Your current permissions do not allow access to this draft.');
  }
  const storageMessage=text('浏览器无法记录保存请求，本次修改未发送。请先复制修改，再检查浏览器存储。',
    'Your browser couldn’t record the save request. Your changes weren’t sent. Copy your edits before checking browser storage.');
  const saveMessage = introductionEnabled && module === 'introduction' ? ({
    loading: text('正在读取个人介绍。', 'Reading your introduction.'),
    'no-site': text('此账户没有可编辑的网站。', 'This account has no editable website.'),
    'session-expiring': sessionNotice,
    'read-error': text('暂时无法读取个人介绍。', 'Your introduction could not be read.'),
    unavailable: text('个人介绍服务尚未开放。', 'Introduction service is unavailable.'),
    denied: deniedMessage(dirtyModules.includes('introduction')),
    unsupported: text('此介绍含多条记录，当前编辑器无法加载。', 'This introduction contains multiple records that this editor cannot load.'),
    saving: text('正在核对保存回执。', 'Confirming the save receipt.'),
    unknown: text('保存结果待核对，修改仍保留。', 'The save is unconfirmed. Your edits are still here.'),
    conflict: recoveryEnabled ? text('草稿版本或原回执需要核对。请先保留当前修改，再撤销并与已存版本比较。','Review the saved version or original receipt. Copy your edits before undoing them to compare with the saved draft.') :
      text('另一个会话已更新草稿。请保留当前修改，再读取最新版本。', 'Another session updated the draft. Keep a copy of your edits before reloading.'),
    advanced: text('原保存有回执，另一个会话已提交更新版本。请保留当前修改，再读取最新版本。',
      'The save has a receipt and a newer version exists. Keep a copy of your edits before reloading.'),
    invalid: text('提交内容无效或超过双语总长度限制。', 'The submission is invalid or exceeds the combined text size limit.'),
    storage: dirtyModules.includes('introduction')?storageMessage:undefined,
    confirmed: dirtyModules.includes('introduction')?
      savedMessage('原保存回执已确认','The original save receipt is confirmed',true):
      text('已保存个人介绍（原保存回执已确认）。','Introduction saved. The original save receipt is confirmed.'),
    saved: savedMessage('已保存个人介绍','Introduction saved',dirtyModules.includes('introduction')),
    ready: undefined,
  }[outcome ?? readiness ?? 'loading']) : undefined;
  const [checkpointFailed,setCheckpointFailed]=useState(false);
  const needsLogin = recoveryEnabled && (readiness==='denied'||outcome==='denied'||
    readiness==='session-expiring'||outcome==='session-expiring'||textPersistence.state?.phase==='denied'||
    textPersistence.state?.phase==='renewal');
  async function reauthenticate() {
    if (!await flushDraftRecovery()) {setCheckpointFailed(true);return;}
    window.location.assign('/login?recoverEditor=1');
  }
  const recoveryMessage=recoveryEnabled&&dirtyModules.length&&(checkpoint==='unavailable'||checkpointFailed)
    ?text('此标签页无法保管未提交的修改。离开前请保留一份副本。','This tab could not preserve your unsaved edits. Keep a copy before leaving.')
    :undefined;
  const usesText = resumeTextEnabled && isTextSection(module);
  const textReady = !!textPersistence.state?.snapshot;
  const [runningPageSave,setRunningPageSave]=useState(false);
  const [pageAttempt,setPageAttempt]=useState<{scope:string|undefined;page:EditorModule;checking:boolean;owners:readonly EditorModule[];
    failed:readonly EditorModule[]}>();
  const parts=usesText?pageOwners.map(owner=>({owner,worker:owner==='site-text'?siteTextPersistence:
    owner==='profile'&&module==='contact'?profileCopyPersistence:textPersistence})):[];
  const awaitingReceipt=parts.filter(({worker})=>!!worker.state?.pending&&worker.state.phase!=='conflict');
  const writable=parts.filter(({owner,worker})=>!!worker.state?.snapshot&&worker.state.phase!=='conflict'&&pageDirty(owner));
  const retryable=parts.filter(({worker})=>!worker.state?.snapshot&&
    (worker.state?.phase==='failure'||worker.state?.phase==='renewal'));
  const checking=awaitingReceipt.length>0;
  const reading=!checking&&!writable.length&&retryable.length>0;
  const planned=checking?awaitingReceipt:reading?retryable:writable;
  const busy=runningPageSave||parts.some(({worker})=>worker.state?.phase==='saving');
  async function runPageSave() {
    if(busy||!planned.length)return;
    const attempt={scope,page:module,checking,owners:reading?[]:planned.map(({owner})=>owner),failed:[] as EditorModule[]};
    setRunningPageSave(true);
    setPageAttempt(attempt);
    try {
      const results=await Promise.allSettled(planned.map(({worker})=>reading?worker.refresh():worker.save(module)));
      const failed=planned.filter((_,index)=>results[index].status==='rejected').map(({owner})=>owner);
      setPageAttempt({...attempt,failed});
      if(assets?.mode==='real'&&planned.some(({owner})=>owner==='projects'))await assets.refresh();
    } finally {
      setRunningPageSave(false);
    }
  }
  const textMessages=parts.flatMap(({owner,worker})=>{
    const phase=worker.state?.phase??'loading';
    const unsaved=pageDirty(owner);
    const attempted=pageAttempt?.scope===scope&&pageAttempt?.page===module&&pageAttempt.owners.includes(owner);
    const message=(attempted&&pageAttempt.failed.includes(owner))?text('暂时无法完成此项操作。','This operation could not be completed.'):({
      loading:text('正在读取草稿。','Reading your draft.'),
      failure:text('暂时无法读取草稿。','Your draft could not be read.'),
      'no-site':text('此账户没有可编辑的网站。','This account has no editable website.'),
      renewal:sessionNotice,
      denied: deniedMessage(unsaved),
      saving:text('正在核对保存回执。','Confirming the save receipt.'),
      unknown:text('保存结果待核对。','The save is unconfirmed.'),
      conflict:recoveryEnabled?text('草稿版本或原回执需要核对。请先保留当前修改，再撤销并与已存版本比较。','Review the saved version or original receipt. Copy your edits before undoing them to compare with the saved draft.'):
        text('另一个会话已更新草稿。请保留当前修改，再读取最新版本。','Another session updated the draft. Keep a copy of your edits before reloading.'),
      invalid:text('提交内容无效或超过限制。','The submission is invalid or exceeds its limits.'),
      storage:attempted&&unsaved?storageMessage:undefined,
      saved:attempted?(pageAttempt.checking?
        savedMessage('原保存回执已确认','The original save receipt is confirmed',unsaved):
        savedMessage('已保存草稿','Draft saved',unsaved)):undefined,
      ready:undefined,
    }[phase]);
    if(!message)return [];
    const label=owner==='site-text'?(module==='profile'?text('更新时间标签','Updated-at label'):
      module==='projects'?text('栏目标题与展示设置','Section title and display settings'):text('栏目标题','Section title')):
      owner==='profile'&&module==='contact'?text('联系区小标题','Contact headings'):
      text('正文','Content');
    return [parts.length===1?message:label+text('：', ': ')+message];
  });
  const textAction=usesText?{
    label:checking?text('核对保存结果','Check save status'):reading?text('重新读取','Retry read'):text('保存草稿','Save draft'),
    run:()=>void runPageSave(),
    enabled:!busy&&planned.length>0,
  }:undefined;
  const preview=useMemo(()=>resumePreviewSource({kind:'local',draft,guides:guideOverrides,showExamples},previewLocale)!.preview,
    [draft,guideOverrides,showExamples,previewLocale]);
  const heading = sectionTitleField(module);
  const updateSiteText = (siteText: SiteTextDraft) => setDraft(current => ({...current, 'site-text': siteText}),false,'site-text');
  const contactCopy=(field:'contactFocusHeading'|'contactStatusHeading')=>
    <FieldFeedbackContext.Provider value={profileCopyFields}>
      <fieldset className="editor-owned-controls" data-edit-owner="profile" disabled={recovering||(resumeTextEnabled&&!profileCopyPersistence.state?.snapshot)}>
        <FieldMatrix>
          <ProfileCopyField field={field} profile={draft.profile} onChange={(language,value)=>setDraft(current=>({...current,
            profile:{...current.profile,translations:{...current.profile.translations,
              [language]:{...current.profile.translations[language],[field]:value}}},
          }),false,'profile')}/>
        </FieldMatrix>
      </fieldset>
    </FieldFeedbackContext.Provider>;
  const footerCopy=module==='profile'&&<FieldFeedbackContext.Provider value={siteTextFields}>
    <fieldset className="editor-owned-controls profile-footer-copy" data-edit-owner="site-text" disabled={!siteTextReady||recovering}>
      <FieldMatrix aligned><SiteTextField draft={draft['site-text']} onChange={updateSiteText} field="updatedAtLabel" label={text('更新时间标签','Updated-at label')}/></FieldMatrix>
      <p className="editor-note profile-timestamp-note">{text('实际更新时间由发布服务确认。','The publication service sets the update timestamp.')}</p>
    </fieldset>
  </FieldFeedbackContext.Provider>;
  const contactArea = module === 'contact' || module === 'links' || module === 'site-text';
  const activeSection = contactArea ? 'contact' : module;
  const custom = customSectionTitle(draft, activeSection, locale);
  const title = (module: EditorModule, zh: string, en: string) => customSectionTitle(draft, module, locale) ?? text(zh, en);
  const titles: Record<EditorModule, string> = {
    profile: text('个人资料', 'Profile'),
    introduction: text('个人介绍', 'Introduction'),
    education: title('education', '教育经历', 'Education'),
    experience: title('experience', '工作经历', 'Experience'),
    projects: title('projects', '项目经历', 'Projects'),
    skills: title('skills', '技能', 'Skills'),
    awards: title('awards', '荣誉奖项', 'Awards'),
    contact: title('contact', '联系栏', 'Contact'),
    links: text('公开链接', 'Public links'),
    'site-text': text('网站文案', 'Website copy'),
  };

  useLayoutEffect(() => mountEditorSections(scope, setModule), [scope]);
  useEffect(()=>{
    previewSessionChanged.current=false;
  },[scope]);
  useEffect(()=>{
    return watchAccountSession(()=>{
      previewSessionChanged.current=true;
      setScopedExample(undefined);
      // Keep the preview's own session invalidation active until it can
      // clear its private view. The inline workspace has no dialog watcher.
      if(previewPanel==='publication')reloadInvalidWorkspace();
    },true);
  },[previewPanel]);
  useEffect(()=>{
    if(!publicationOpen||!publicationCandidate||publicationPreview)return;
    const refresh=()=>{if(document.visibilityState==='visible')reloadPublication();};
    document.addEventListener('visibilitychange',refresh);
    return ()=>document.removeEventListener('visibilitychange',refresh);
  },[publicationOpen,publicationCandidate,publicationPreview,reloadPublication]);

  useLayoutEffect(() => {
    const element = workspace.current;
    if (!element) return;
    setWide(element.clientWidth >= 1000);
    const observer = new ResizeObserver(([box]) => setWide(box.contentRect.width >= 1000));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return <DashboardShell section={publicationOpen?'publish':activeSection}
    initialSettings={initialPreview==='appearance'} settingsPreview={{appearance,onAppearance:setAppearance,assets,modified,showExamples}}
    editorDraft={draft} onPreview={openPreview} onEditorNavigate={()=>setPreviewPanel(undefined)} fileNavigation={privateAssets||fileExperience}>
    <div className="resume-editor" ref={workspace} hidden={publicationOpen}>
      <header className="editor-heading">
        <h1 className={custom ? 'dashboard-custom-label' : undefined} title={custom}>{custom ?? (contactArea ? text('联系与链接', 'Contact & links') : titles[module])}</h1>
        <div className="editor-header-tools">
          <TranslationSettings placement="editor"/>
          <div className="editor-view-switch"><EditorModeSwitcher options={[[ 'edit', text('编辑', 'Edit') ], [ 'preview', text('预览', 'Preview') ]]}
            selected={choice} select={value => {setFocused(undefined);setMode(value === 'preview' ? 'preview' : 'edit');}}
            label={text('工作区视图', 'Workspace view')}/></div>
        </div>
      </header>
      <InlineTranslation module={module}>
      <div className="editor-columns" data-mode={mode}>
        <AiEditorContext.Provider value={{draft,module,baseline:aiBaseline,editSequence:aiSnapshot,adopt:applyAi}}>
        <FieldFeedbackContext.Provider value={fields}>
          <EditorPanel mode={mode} module={module} dirtyModules={dirtyModules} titles={titles} setFocused={setFocused}
            saveAction={textAction??saveAction} reauthenticate={needsLogin?()=>void reauthenticate():undefined}
            saveMessages={[...(usesText?textMessages:saveMessage?[saveMessage]:[]),...(recoveryMessage?[recoveryMessage]:[])]}
            hasCustomNames={dirtyModules.some(key => customSectionTitle(draft, key, locale))}
            canUndo={!busy&&(pageOwners.some(pageDirty) || !!guideOverrides[module])} cancel={undo}
            subNavigation={contactArea && <div className="editor-contact-areas">
              <EditorModeSwitcher options={[
                ['contact', text('联系栏', 'Contact')], ['links', text('公开链接', 'Public links')], ['site-text', text('网站文字', 'Site text')],
              ]} selected={module} dirty={dirtyModules} select={selectEditorSection} label={text('联系与链接区域', 'Contact and links areas')}/>
            </div>}>
            {heading && <FieldFeedbackContext.Provider value={siteTextFields}>
              <fieldset className="editor-fields editor-section-title" data-edit-owner="site-text" disabled={!siteTextReady||recovering}>
                <legend>{text('栏目标题', 'Section title')}</legend>
                <FieldMatrix aligned>
                  <SiteTextField draft={draft['site-text']} onChange={updateSiteText} field={heading} label={text('栏目标题', 'Section title')}/>
                </FieldMatrix>
              </fieldset>
            </FieldFeedbackContext.Provider>}
            {['profile','projects','site-text'].includes(module)&&<>
              {fileExperience&&!privateAssets&&<FileExperienceControls scope={scope}/>}
              {assets&&<AssetNotice workspace={assets}/>}
            </>}
            {assets&&module==='profile'&&<AssetSlot workspace={assets} slot="avatar" initials={draft.profile.shared.avatarInitials}/>}
            {assets&&module==='site-text'&&<div className="media-resumes-editor">
              <AssetSlot workspace={assets} slot="pdf-zh"/><AssetSlot workspace={assets} slot="pdf-en"/>
            </div>}
            {module === 'profile' ? <ProfileFields profile={draft.profile} disabled={recovering||(usesText&&!textReady)} footerCopy={footerCopy}
              onChange={profile => setDraft(current => ({...current, profile}))}/> : module==='contact' ?
              <ContactEditor draft={draft.contact} contentLocale={locale} disabled={recovering||(usesText&&!textReady)}
                focusHeading={contactCopy('contactFocusHeading')} statusHeading={contactCopy('contactStatusHeading')}
                onChange={contact => setDraft(current => ({...current, contact}))}/> :
              <TextEditGate disabled={recovering||(usesText&&!textReady)}>{module === 'education' ?
              <EducationEditor rows={draft.education} contentLocale={locale}
                onChange={education => setDraft(current => ({...current, education}))}/> :
            module === 'experience' ?
              <ExperienceEditor rows={draft.experience} contentLocale={locale}
                onChange={experience => setDraft(current => ({...current, experience}))}/> :
            module === 'projects' ? <>
              <ProjectsEditor assets={assets} rows={draft.projects} contentLocale={locale}
                pairs={methodPairs.pairs} addPair={methodPairs.add} removePair={pairSave?methodPairs.remove:undefined}
                sharedLinkCopy={<FieldFeedbackContext.Provider value={siteTextFields}>
                  <fieldset className="editor-owned-controls" data-edit-owner="site-text" disabled={!siteTextReady||recovering}>
                    <SiteTextField draft={draft['site-text']} onChange={updateSiteText} field="kaggleLabel"
                      label={text('链接文字（全站共用）','Link label (site-wide)')}/>
                  </fieldset>
                </FieldFeedbackContext.Provider>}
                onChange={projects => setDraft(current => ({...current, projects}))}/>
              {pairSave&&<div className="editor-note">
                <p role="status">{pairSave.phase==='unknown'?text('配对保存结果待核对。','The pair save result is unconfirmed.'):
                  pairSave.phase==='conflict'?text('配对版本已变化。请重新读取。','Pairs changed. Read the latest version.'):
                  pairSave.phase==='failure'?text('配对暂时不可用。','Method pairs are temporarily unavailable.'):
                  pairSave.dirty&&!pairSave.ready?text('先保存项目草稿。','Save the project draft first.'):''}</p>
                <button type="button" className="dashboard-action dashboard-action-text"
                  disabled={pairSave.phase==='loading'||pairSave.phase==='saving'||
                    (pairSave.phase==='ready'&&(!pairSave.ready||!pairSave.dirty))}
                  onClick={()=>void (pairSave.phase==='failure'||pairSave.phase==='conflict'?pairSave.refresh():pairSave.save())}>
                  {pairSave.phase==='failure'||pairSave.phase==='conflict'?text('重新读取','Read again'):
                    pairSave.hasAttempt?text('核对保存结果','Check save status'):text('保存方法配对','Save method pairs')}
                </button>
              </div>}
            </> :
            module === 'skills' ?
              <SkillsEditor rows={draft.skills} contentLocale={locale}
                onChange={skills => setDraft(current => ({...current, skills}))}/> :
            module === 'awards' ?
              <AwardsEditor rows={draft.awards} contentLocale={locale}
                onChange={awards => setDraft(current => ({...current, awards}))}/> :
            module === 'links' ?
              <SiteLinksEditor draft={draft.links}
                onChange={links => setDraft(current => ({...current, links}))}/> :
            module === 'site-text' ?
              <SiteTextEditor draft={draft['site-text']} onChange={updateSiteText} fileControlsAvailable={!!assets}/> :
              <div className="editor-introduction">
                <PairedField identity={{field: 'introduction'}} label={text('个人介绍', 'Introduction')} value={language => draft.introduction[language]} multiline long hideLegend
                  maxLength={INTRODUCTION_LIMIT} disabled={recovering||(introductionEnabled && readiness !== 'ready')}
                  onChange={(language, value) => setDraft(current => ({...current, introduction: {...current.introduction, [language]: value}}))}
                  count={value => value.length + ' / 20,000'}
                  error={value => validIntroduction(value) ? undefined : text('内容含无效字符或超过长度上限。',
                    'The introduction contains invalid characters or exceeds the length limit.')}/>
              </div>}
            </TextEditGate>}
          </EditorPanel>
        </FieldFeedbackContext.Provider>
        </AiEditorContext.Provider>
        <section className="editor-preview" data-mode={mode} data-preview-source={showExamples ? 'mixed' : 'draft'} aria-label={text('网站预览', 'Website preview')}>
          <div className="editor-preview-guide">
            {(product||textRehearsal)&&scope&&introductionEnabled&&resumeTextEnabled&&<button type="button" className="dashboard-action dashboard-action-text"
              onClick={()=>openPreview('saved')}>{text('预览已保存网站','Preview saved site')}</button>}
            {showExamples && <span>{text('灰色为填写示例，不会保存', 'Gray text is an example and won’t be saved')}</span>}
            <button type="button" className="dashboard-action dashboard-action-text"
              onClick={() => setShowExamples(show => !show)}>
              {showExamples ? text('隐藏示例', 'Hide examples') : text('显示示例', 'Show examples')}
            </button>
          </div>
          <FullSitePreview assets={assets} modified={modified} focused={focused}
            preview={preview} showExamples={showExamples}
            locale={previewLocale} module={module === 'links' ? 'profile' : activeSection} onLocaleChange={setPreviewLocale}/>
        </section>
      </div>
      </InlineTranslation>
    </div>
    {scope&&publicationOpen&&<PublicationWorkspace ownerPublication={ownerPublication?{...ownerPublication,scope}:undefined}
      fullScope={fullPublication?scope:undefined} controller={publicationCandidate?publication:undefined}
      example={allowExample?example:undefined} onExample={value=>setScopedExample({scope,value})}
      dirty={dirtyModules.length>0} onPreview={setPublicationPreview}/>}
    {scope&&previewPanel&&(!publicationOpen||publicationPreview)&&<SitePreviewDialog key={scope}
      assets={assets} draft={draft} scope={scope} dirty={dirtyModules.length>0}
      guides={guideOverrides} modified={modified} showExamples={showExamples} savedEnabled={introductionEnabled&&resumeTextEnabled}
      panel="preview" initialSource={previewPanel==='saved'?'saved':publicationPreview}
      exampleSaved={previewExample?exampleDraft(previewExample.savedRevision):undefined}
      published={previewExample?examplePreview(previewExample):undefined}
      publicationCandidate={publicationCandidate} appearance={appearance} onAppearance={setAppearance}
      onClose={()=>{
        if(publicationOpen){
          if(publicationCandidate)reloadPublication();
          setPublicationPreview(undefined);
        }else setPreviewPanel(undefined);
      }}/>}
  </DashboardShell>;
}

function ProfileCopyField({field,profile,onChange}:{
  field:keyof typeof profileLocalized;profile:LocalDraft['profile'];onChange:(language:ContentLocale,value:string)=>void;
}) {
  const {locale}=useUiLocale();
  const [zh,en,limit]=profileLocalized[field];
  const label=field==='emailActionLabel'?(locale==='zh'?'首页邮件入口文字':'Homepage email button label'):locale==='zh'?zh:en;
  return <PairedField section="profile" identity={{field}} label={label} maxLength={limit}
    value={language=>profile.translations[language][field]} onChange={onChange}/>;
}

function ProfileFields({profile, onChange, disabled, footerCopy}: {
  profile: LocalDraft['profile']; onChange: (profile: LocalDraft['profile']) => void; disabled:boolean; footerCopy:ReactNode;
}) {
  const {locale} = useUiLocale();
  const text = (zh: string, en: string) => locale === 'zh' ? zh : en;
  const localized = (field:keyof typeof profileLocalized) =>
    <ProfileCopyField field={field} profile={profile} onChange={(language,value)=>onChange({...profile,translations:{
      ...profile.translations,[language]:{...profile.translations[language],[field]:value},
    }})}/>;
  const shared = (key: keyof typeof profileShared) => {
    const [zh, en, limit] = profileShared[key];
    return <RecordField identity={{field: key}} label={text(zh, en)} maxLength={limit} value={profile.shared[key]} sharedRow
      compact={key === 'avatarInitials' || key === 'graduationValue'}
      onChange={value => onChange({...profile, shared: {...profile.shared, [key]: value}})}/>;
  };
  return <div className="profile-form">
    <fieldset className="profile-group" disabled={disabled}>
      <legend>{text('基本资料', 'Personal details')}</legend>
      <FieldMatrix aligned>
        {localized('name')}
        {localized('avatarLabel')}
        {shared('avatarInitials')}
        {shared('graduationValue')}
      </FieldMatrix>
    </fieldset>
    <fieldset className="profile-group" disabled={disabled}>
      <legend>{text('网站文案', 'Website copy')}</legend>
      <FieldMatrix aligned>
        {localized('navAboutLabel')}
        {localized('graduationLabel')}
        {localized('emailActionLabel')}
      </FieldMatrix>
    </fieldset>
    <section className="profile-group" aria-labelledby="profile-footer-title">
      <h3 id="profile-footer-title">{text('页脚','Footer')}</h3>
      <fieldset className="editor-owned-controls" disabled={disabled}>
        <FieldMatrix aligned>
          {shared('footerName')}
          {shared('copyright')}
        </FieldMatrix>
      </fieldset>
      {footerCopy}
    </section>
  </div>;
}
