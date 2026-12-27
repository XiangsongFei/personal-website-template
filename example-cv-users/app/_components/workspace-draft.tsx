'use client';

import {useUiLocale} from './ui-locale';
import {checkProductSession} from '../../lib/editor/session-check';

import {createContext, useState, useContext, useEffect, useEffectEvent, useLayoutEffect, useMemo, useSyncExternalStore, type ReactNode} from 'react';
import {clearFileExperience, retainFileExperience} from '../../lib/assets/local-experience';
import {announceSavedPreviewChange} from '../../lib/editor/saved-preview-change';
import {forgetFullPublication} from '../../lib/publication/j6-release-contract';
import {forgetTranslation} from '../../lib/ai/translation-preference';
import type {AiAccessMode} from '../../lib/ai/contract';
import {forgetAiRequests} from '../../lib/ai/pending';
import {forgetSetupReceipts} from '../../lib/site/owner-setup-client';
import {expireDraftRecovery,openDraftRecovery,type RecoveredDraft} from '../../lib/editor/draft-recovery-client';
import {watchAccountSession} from '../../lib/account/session-change';
import {watchOwnerQualificationActivity} from '../../lib/site/owner-qualification-activity-client';
import {rejectWorkspaceHistory, resetWorkspaceHistory, setWorkspaceHistoryView, verifyUpcomingWorkspaceTraversal, verifyWorkspaceTraversal} from './workspace-history';
import {bilingualFieldKey, collectEditorFields, modifiedEditorFields, reviewChanges, type FieldKey, type Reviews} from '../../lib/editor/bilingual-review';
import {cancelModule, editorModules, emptyDraft, moduleIsDirty, type EditorModule, type LocalDraft} from '../../lib/editor/draft';
import {copyPageDraft, pageDraftOwners} from '../../lib/editor/page-draft';
import {guideFieldCleared, updateGuideOverrides, type GuideOverrides} from '../../lib/editor/preview-model';
import {guidePlaceholder} from '../../lib/editor/filling-guide';
import {defaultPreviewAppearance,type PreviewAppearance} from '../../lib/editor/preview-appearance';
import {appearancePath,parseAppearanceCommand,parseAppearanceSnapshot,parsePersistedAppearance,
  type AppearanceCommand,type AppearanceSnapshot} from '../../lib/editor/appearance-persistence';
import {forgetSiteVersionOperation,requestDraftMetadata} from '../../lib/editor/draft-metadata-client';
import {methodPairMarker,parseMethodPairCommand} from '../../lib/editor/method-pair-persistence';
import {introductionPath, introductionText, mergeSavedIntroduction, parseIntroduction, parseSaveReceipt,
  prepareIntroduction, workspaceScopeHeader, type Introduction, type SaveAttempt} from '../../lib/editor/introduction-dto';

import {applyTextContent, isTextSection, parseTextSnapshot, resumeTextPath, textCommand, textCommandDigest, textSections,
  textContent, type TextReceiptKey, type TextSection, type TextSnapshot} from '../../lib/editor/resume-text';
import {readPendingText, recordPendingText, removePendingText, retirePendingTextAtRevision, removePendingScope, type PendingKey, type PendingSection} from '../../lib/editor/pending-text';

import type {parseSiteVersionBasis} from '../../lib/editor/site-version-persistence';

type SiteVersionBasis=ReturnType<typeof parseSiteVersionBasis>;

type DraftEntry = {
  scope: string;
  draft: LocalDraft;
  reviews: Partial<Record<EditorModule, Reviews>>;
  dirtyModules: readonly EditorModule[];
  guideOverrides: GuideOverrides;
};
const noReviews: Reviews = new Map();
const noGuideOverrides: GuideOverrides = {};
const DraftRecoveryEnabled = createContext(false);
const DraftScope = createContext<string | undefined>(undefined);
type PreviewCapabilities={recruitment?:boolean;talent?:boolean;textRehearsal?:false|'memory'|'postgres'|'managed'|'owner';productText?:boolean;introduction?:boolean;text?:boolean;draftMetadata?:boolean;privateAssets?:boolean;fileExperience?:boolean};
const PreviewCapabilitiesContext=createContext<PreviewCapabilities>({});
const ShareNavigationContext=createContext(false);
const AiModeContext=createContext<AiAccessMode>('closed');
export function useAiMode(){return useContext(AiModeContext);}
export function useShareNavigation(){return useContext(ShareNavigationContext);}
export function usePreviewCapabilities(){return useContext(PreviewCapabilitiesContext);}
const listeners = new Set<() => void>();
let currentScope: string | undefined;
let entry: DraftEntry | undefined;
let previewAppearance = defaultPreviewAppearance;
type AppearancePersistence={
  phase:'loading'|'ready'|'saving'|'unknown'|'conflict'|'failure';
  snapshot?:AppearanceSnapshot;
  attempt?:AppearanceCommand;
};
let appearancePersistence:AppearancePersistence|undefined;
type IntroductionState = {scope: string} & (
  {state: 'loading' | 'no-site' | 'read-error' | 'session-expiring' | 'unavailable' | 'denied' | 'unsupported'} |
  {state: 'ready'; baseline: Introduction;
    outcome?: 'saved' | 'confirmed' | 'storage' | 'saving' | 'unknown' | 'session-expiring' | 'conflict' | 'advanced' | 'invalid' | 'denied';
    attempt?: SaveAttempt; pending?:PendingKey<'introduction'>; retryUnsent?: boolean});
let introduction: IntroductionState | undefined;
type TextPersistence = {phase:'storage'|'loading'|'ready'|'saving'|'unknown'|'failure'|'conflict'|'denied'|'no-site'|'renewal'|'invalid'|'saved';
  snapshot?:TextSnapshot; pending?:TextReceiptKey; submitted?:TextSnapshot['content']};
let textDrafts: ReadonlyMap<TextSection,TextPersistence> = new Map();
let operationSequence=0;
let draftEditSequence=0;
let restoreSequence=0;
const editsAwaitingRestoredBaseline=new Set<EditorModule>();
let appearanceEditedLocally=false;

type Recovery = {
  scope:string;
  loaded?:Awaited<ReturnType<typeof openDraftRecovery>>;
  remaining:RecoveredDraft;
  conflicts:RecoveredDraft;
  saved?:string;
  generation:number;
  pending?:Promise<void>;
};
let recovery:Recovery|undefined;
let recoveryState:'waiting'|'ready'|'unavailable'='waiting';

function checkpointDraft() {
  const active=recovery;
  if(!active?.loaded||currentScope!==active.scope)return;
  const changes={...active.remaining};
  if(entry?.scope===active.scope)for(const section of entry.dirtyModules){
    if(active.remaining[section])continue;
    const state=getSectionBaseline(section);
    const conflict=active.conflicts[section];
    if(conflict)changes[section]={...conflict,draft:entry.draft[section]};
    else if(state)changes[section]={siteId:state.siteId,revision:state.revision,draft:entry.draft[section],
      unconfirmedScope:state.pending?active.scope:undefined};
  }
  const serialized=JSON.stringify(changes);
  if(serialized===active.saved)return;
  for(const section of modules)if(!changes[section])delete active.conflicts[section];
  active.saved=serialized;
  const generation=++active.generation;
  const current=()=>active===recovery&&generation===active.generation&&currentScope===active.scope;
  active.pending=active.loaded.save(changes,current).then(()=>{
    if(current()){recoveryState='ready';for(const listener of listeners)listener();}
  },()=>{
    if(current()){active.saved=undefined;recoveryState='unavailable';for(const listener of listeners)listener();}
  });
}

function getSectionBaseline(section:EditorModule) {
  if(section==='introduction'&&introduction?.state==='ready')
    return {...introduction.baseline,draft:introductionText(introduction.baseline),pending:!!introduction.pending};
  if(isTextSection(section)){
    const state=textDrafts.get(section);
    if(state?.snapshot)return {...state.snapshot,draft:applyTextContent(emptyDraft,section,state.snapshot.content)[section],pending:!!state.pending};
  }
}

function restoreCheckpoint(active:Recovery) {
  for(const section of modules){
    const saved=active.remaining[section];
    if(!saved)continue;
    const baseline=getSectionBaseline(section);
    if(!baseline||entry?.dirtyModules.includes(section))continue;
    delete active.remaining[section];
    if(baseline.siteId!==saved.siteId)continue;
    const draft={...(entry?.draft??emptyDraft),[section]:saved.draft} as LocalDraft;
    if(!moduleIsDirty(draft,section,{...draft,[section]:baseline.draft}))continue;
    const current=entry?.draft??withSavedText({...emptyDraft,
      introduction:introduction?.state==='ready'?introductionText(introduction.baseline):emptyDraft.introduction},textDrafts);
    entry={scope:active.scope,draft:{...current,[section]:saved.draft},reviews:entry?.reviews??{},
      dirtyModules:[...(entry?.dirtyModules??[]),section],guideOverrides:entry?.guideOverrides??{}};
    // A newly authenticated Session must never replay an old pending write, or
    // silently overwrite a revision that advanced while this tab was away.
    if(saved.revision!==baseline.revision||(saved.unconfirmedScope&&saved.unconfirmedScope!==active.scope)){
      active.conflicts[section]=saved;
      if(section==='introduction'&&introduction?.state==='ready')introduction={...introduction,outcome:'conflict'};
      if(isTextSection(section))textDrafts=new Map(textDrafts).set(section,{...textDrafts.get(section),phase:'conflict'});
    }
  }
  updateDraftGuards();
}

function stopDraftRecovery() {
  recovery=undefined;
  recoveryState='waiting';
}

export async function flushDraftRecovery() {
  checkpointDraft();
  const active=recovery;
  while(active&&active===recovery){
    const pending=active.pending;
    await pending;
    if(pending===active.pending)break;
  }
  return !entry?.dirtyModules.length||(active===recovery&&recoveryState==='ready');
}

function notify() {
  if(recovery?.loaded&&recovery.scope===currentScope){
    if(Object.keys(recovery.remaining).length)restoreCheckpoint(recovery);
    checkpointDraft();
  }
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function useRestoreSequence() {
  return useSyncExternalStore(subscribe,()=>restoreSequence,()=>0);
}
function warnBeforeLeaving(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true;
}
export function clearWorkspaceDraft() {
  stopDraftRecovery();
  if (!entry && !introduction && !textDrafts.size && !appearancePersistence && !appearanceEditedLocally && previewAppearance===defaultPreviewAppearance) return;
  draftEditSequence++;
  entry = undefined;
  introduction = undefined;
  previewAppearance = defaultPreviewAppearance;
  appearancePersistence=undefined;
  appearanceEditedLocally=false;
  editsAwaitingRestoredBaseline.clear();
  textDrafts = new Map();
  operationSequence++;
  window.removeEventListener('beforeunload', warnBeforeLeaving);
  window.removeEventListener('pagehide', clearWorkspaceDraft);
  notify();
}

export function invalidateRestoredWorkspaceDraft(scope:string,before:SiteVersionBasis,after:SiteVersionBasis) {
  if(scope!==currentScope||before.siteId!==after.siteId)return;
  // Saving any of these resources always advances its revision under the same
  // site lock. This restore used the original basis and advanced it, so a
  // competing save at exactly that basis could neither precede it nor follow
  // it. Older keys could have receipts and remain available for reconciliation.
  for(const section of textSections){
    if(after.sections[section]<=before.sections[section])continue;
    try {retirePendingTextAtRevision(window.localStorage,scope,section,before.siteId,before.sections[section]);}
    catch { /* Storage may be unavailable. */ }
  }
  for(const {key,parse,expected,restored} of [
    {key:appearanceMarker(scope),parse:parseAppearanceCommand,expected:before.appearance,restored:after.appearance},
    {key:methodPairMarker(scope),parse:parseMethodPairCommand,expected:before.methodPairs,restored:after.methodPairs},
  ]){
    if(restored<=expected)continue;
    try {
      const raw=sessionStorage.getItem(key);
      if(!raw)continue;
      const marker=parse(JSON.parse(raw));
      if(marker.siteId===before.siteId&&marker.expectedRevision===expected)sessionStorage.removeItem(key);
    } catch { /* Keep an original that cannot be identified. */ }
  }
  resetRestoredWorkspaceBaselines(scope);
}

export function resetRestoredWorkspaceBaselines(scope:string){
  if(scope!==currentScope)return;
  // Keep local edits made since dispatch while replacing saved baselines.
  const previous=entry?.scope===scope?entry:undefined;
  editsAwaitingRestoredBaseline.clear();
  for(const section of previous?.dirtyModules??[])editsAwaitingRestoredBaseline.add(section);
  entry=previous?.dirtyModules.length?{...previous,draft:previous.dirtyModules.reduce(
    (draft,module)=>cancelModule(draft,module,previous.draft),emptyDraft)}:undefined;
  const savedAppearance=appearancePersistence?.snapshot;
  if(savedAppearance)appearanceEditedLocally=JSON.stringify(previewAppearance)!==
    JSON.stringify(savedAppearance.appearance??defaultPreviewAppearance);
  if(!appearanceEditedLocally)previewAppearance=defaultPreviewAppearance;
  introduction=undefined;
  appearancePersistence=undefined;
  textDrafts=new Map();
  operationSequence++;
  draftEditSequence++;
  restoreSequence++;
  updateDraftGuards();
  notify();
  announceSavedPreviewChange(scope,'restore');
}

function forgetTextScope(scope?: string) {
  if (scope) {
    try {removePendingScope(window.localStorage,scope);} catch { /* Storage may be disabled. */ }
    try {window.sessionStorage.removeItem(appearanceMarker(scope));} catch { /* Storage may be disabled. */ }
    try {window.sessionStorage.removeItem(methodPairMarker(scope));} catch { /* Storage may be disabled. */ }
  }
}
export function leaveWorkspace() {
  clearFileExperience();
  forgetAiRequests();
  forgetSetupReceipts();
  forgetTranslation();
  forgetSiteVersionOperation();
  forgetFullPublication();
  forgetTextScope(currentScope);
  currentScope = undefined;
  clearWorkspaceDraft();
  resetWorkspaceHistory();
}

export function reloadInvalidWorkspace() {
  clearFileExperience();
  forgetAiRequests();
  forgetSetupReceipts();
  forgetTranslation();
  forgetSiteVersionOperation();
  forgetFullPublication();
  currentScope = undefined;
  clearWorkspaceDraft();
  rejectWorkspaceHistory();
  location.reload();
}

export function WorkspaceDraftScope({scope, path, unavailable, verifyFileSession, ownerQualificationActivity, textRecovery, aiMode='closed', shareNavigation=false, previewCapabilities={}, children}: {
  scope?: string; path?: string; unavailable?: boolean; verifyFileSession?: boolean; ownerQualificationActivity?: boolean; textRecovery?:boolean; shareNavigation?:boolean; aiMode?:AiAccessMode; previewCapabilities?:PreviewCapabilities; children: ReactNode;
}) {
  useLayoutEffect(() => {
    retainFileExperience(unavailable?undefined:scope);
    if (!unavailable) {
      if (currentScope !== scope) { forgetTextScope(currentScope); forgetAiRequests(scope); forgetSetupReceipts(scope); forgetTranslation(scope); forgetSiteVersionOperation(scope); forgetFullPublication(scope); clearWorkspaceDraft(); }
      currentScope = scope;
    }
    setWorkspaceHistoryView({path, scope}, reloadInvalidWorkspace);
  }, [scope, path, unavailable]);

  const {locale} = useUiLocale();
  const [invalidated, invalidate] = useState<string>();
  useLayoutEffect(() => {
    if (!scope) return;
    const sensitive = previewCapabilities.recruitment &&
      ['/dashboard', '/dashboard/', '/dashboard/recruitment', '/dashboard/enterprise'].includes(path ?? '');
    return watchAccountSession(() => {
      forgetAiRequests();
      forgetSetupReceipts();
      forgetTranslation();
      if (sensitive) invalidate(scope);
      else if (verifyFileSession) reloadInvalidWorkspace();
    }, true);
  }, [scope, verifyFileSession, path, previewCapabilities.recruitment]);

  useEffect(() => {
    if(!scope||!textRecovery||unavailable||path!=='/dashboard/editor')return;
    const controller=new AbortController();
    const state:Recovery={scope,remaining:{},conflicts:{},generation:0};
    recovery=state;
    const resume=(event:PageTransitionEvent)=>{if(event.persisted)location.reload();};
    window.addEventListener('pageshow',resume);
    const stop=watchAccountSession(()=>{
      controller.abort();
      if(recovery===state)clearWorkspaceDraft();
    },true);
    try{expireDraftRecovery(window.sessionStorage);}catch{/* The key request can still report whether recovery is available. */}
    void openDraftRecovery(scope,controller.signal).then(async vault=>{
      const remaining=await vault.read();
      if(controller.signal.aborted||recovery!==state||currentScope!==scope)return;
      state.remaining=remaining;
      state.loaded=vault;
      recoveryState='ready';
      notify();
    }).catch(()=>{
      if(!controller.signal.aborted&&recovery===state){
        recoveryState='unavailable';
        notify();
      }
    });
    return ()=>{
      controller.abort();
      stop();
      window.removeEventListener('pageshow',resume);
      if(recovery===state)stopDraftRecovery();
    };
  },[scope,path,textRecovery,unavailable]);

  useEffect(() => {
    if(scope&&ownerQualificationActivity&&!unavailable)return watchOwnerQualificationActivity(scope);
  }, [ownerQualificationActivity, scope, unavailable]);

  useLayoutEffect(() => {
    const navigation = (window as Window & {navigation?: EventTarget}).navigation;
    const verifyUpcoming = (event: Event) => {
      const {navigationType, destination} = event as Event & {
        navigationType: string; destination: {url: string; sameDocument: boolean};
      };
      if (navigationType === 'traverse' && destination.sameDocument)
        verifyUpcomingWorkspaceTraversal(reloadInvalidWorkspace, new URL(destination.url));
    };
    // Run before the client router restores a history entry. Both Safari and
    // Chromium expose the classic history state on this event.
    const verify = (event: PopStateEvent) => {
      const url = new URL(location.href);
      void verifyWorkspaceTraversal(reloadInvalidWorkspace, url, event.state);
    };
    navigation?.addEventListener('navigate', verifyUpcoming);
    window.addEventListener('popstate', verify, {capture: true});
    return () => {
      navigation?.removeEventListener('navigate', verifyUpcoming);
      window.removeEventListener('popstate', verify, {capture: true});
    };
  }, []);

  if (scope && invalidated === scope) return <main role="alert">
    <p>{locale === 'zh' ? '会话已改变，已清空当前工作台。' : 'Session changed. Workspace cleared.'}</p>
    <a href="/login">{locale === 'zh' ? '重新登录' : 'Sign in'}</a>
  </main>;
  return <DraftRecoveryEnabled.Provider value={!!textRecovery}><DraftScope.Provider value={scope}><PreviewCapabilitiesContext.Provider value={previewCapabilities}><ShareNavigationContext.Provider value={shareNavigation}><AiModeContext.Provider value={aiMode}>{children}</AiModeContext.Provider></ShareNavigationContext.Provider></PreviewCapabilitiesContext.Provider></DraftScope.Provider></DraftRecoveryEnabled.Provider>;
}

const modules = Object.keys(editorModules) as EditorModule[];
const noDirtyModules: readonly EditorModule[] = [];

function draftDirtyModules(draft:LocalDraft,baseline:LocalDraft,refreshed?:EditorModule) {
  if(refreshed)editsAwaitingRestoredBaseline.delete(refreshed);
  // Cold cache placeholders cannot establish that a real edit was undone.
  return modules.filter(module=>editsAwaitingRestoredBaseline.has(module)||moduleIsDirty(draft,module,baseline));
}

function updateDraftGuards() {
  if (entry || introduction || textDrafts.size) window.addEventListener('pagehide', clearWorkspaceDraft);
  if (entry?.dirtyModules.length || (introduction?.state === 'ready' && (introduction.attempt||introduction.pending)) ||
      [...textDrafts.values()].some(value=>value.pending))
    window.addEventListener('beforeunload', warnBeforeLeaving);
  else window.removeEventListener('beforeunload', warnBeforeLeaving);
}

function setIntroduction(value: IntroductionState) {
  introduction = value.state==='ready'&&recovery?.conflicts.introduction?{...value,outcome:'conflict'}:value;
  updateDraftGuards();
  notify();
}

const loadIntroduction = async (scope: string, attempt?: SaveAttempt, reconcile = false, product=false) => {
  const controller = new AbortController();
  const deadline = window.setTimeout(() => controller.abort(), 30_000);
  const headers = {[workspaceScopeHeader]: scope};
  // Match the S2 account transport so browsers send Origin on JSON POSTs
  // even when the document's Referrer-Policy is no-referrer.
  const options = {headers, signal: controller.signal, cache: 'no-store', redirect: 'error', credentials: 'same-origin'} as const;
  try {
    if(product){
      const check=await checkProductSession(scope);
      if(check==='changed'||scope!==currentScope)return {code:'IDENTITY_REQUIRED'};
      if(check!=='confirmed'||controller.signal.aborted)return {code:'SESSION_REFRESH_REQUIRED',beforeDispatch:true};
    }
    const response = await fetch(introductionPath + (reconcile ? '/operation' : ''), attempt ?
      {...options, method: 'POST', headers: {...headers, 'Content-Type': 'application/json'}, body: JSON.stringify(attempt.body)} : options);
    const value = await response.json() as {code?: string; state?: string} | null;
    if (!response.ok && (value?.code === 'WORKSPACE_CHANGED' || value?.code === 'IDENTITY_REQUIRED'))
      return {code: 'IDENTITY_REQUIRED'};
    if (!response.ok && value?.code === 'SESSION_REFRESH_REQUIRED')
      return {code: 'SESSION_REFRESH_REQUIRED', beforeDispatch: true};
    if (response.headers.get(workspaceScopeHeader) !== scope) return {code: 'BUSINESS_UNAVAILABLE'};
    if (!response.ok) return {code: typeof value?.code === 'string' ? value.code : 'BUSINESS_UNAVAILABLE'};
    // The original response can arrive after the account cookie has changed in another tab.
    const check = await fetch(introductionPath, {...options, method: 'HEAD'});
    if (check.status === 409 || check.status === 401) return {code: 'IDENTITY_REQUIRED'};
    if (check.headers.get('X-Workspace-Session-Renewal') === 'required')
      return {code: 'SESSION_REFRESH_REQUIRED'};
    if (!check.ok || check.headers.get(workspaceScopeHeader) !== scope) return {code: 'BUSINESS_UNAVAILABLE'};
    return {value};
  } catch { return {code: 'BUSINESS_UNAVAILABLE'}; }
  finally { window.clearTimeout(deadline); }
};

function acceptSavedIntroduction(scope: string, initial: LocalDraft, previous: Introduction, saved: Introduction, submitted: LocalDraft['introduction'], recoveryEnabled: boolean, checked: boolean) {
  initial=withSavedText(initial,textDrafts);
  const confirmed = introductionText(saved);
  const previousEntry = entry?.scope === scope ? entry : undefined;
  const {draft, reviews, guideOverrides} = previousEntry ?? {
    draft: {...initial, introduction: introductionText(previous)}, reviews: {}, guideOverrides: noGuideOverrides,
  };
  const baseline = {...initial, introduction: confirmed};
  const next = {...draft, introduction: mergeSavedIntroduction(draft.introduction, submitted, confirmed)};
  const dirtyModules = draftDirtyModules(next,baseline,'introduction');
  const introductionReviews = reviewChanges(collectEditorFields(draft, 'introduction'),
    collectEditorFields(next, 'introduction'), collectEditorFields(baseline, 'introduction'),
    reviews.introduction ?? noReviews).reviews;
  // A cleared, now-saved field can show the gray guide again.
  const overrides = {...guideOverrides};
  if (!dirtyModules.includes('introduction')) delete overrides.introduction;
  entry = dirtyModules.length || Object.keys(overrides).length ? {
    scope, draft: next, dirtyModules, reviews: {...reviews, introduction: introductionReviews}, guideOverrides: overrides,
  } : undefined;
  const pending=recoveryEnabled?readMarker(scope,'introduction'):undefined;
  announceSavedPreviewChange(scope,'text');
  setIntroduction({scope,state:'ready',baseline:saved,outcome:pending?'unknown':checked?'confirmed':'saved',pending});
}

function useIntroduction(scope: string | undefined, enabled: boolean, initial: LocalDraft, recoveryEnabled: boolean) {
  const product=usePreviewCapabilities().productText;
  const read = () => enabled && scope && introduction?.scope === scope ? introduction : undefined;
  const state = useSyncExternalStore(subscribe, read, () => undefined);
  const restored=useRestoreSequence();
  async function refresh() {
    if (!enabled || !scope || scope !== currentScope || read()?.state === 'loading' || read()?.state === 'ready') return;
    const operation = {scope, state: 'loading'} as const;
    setIntroduction(operation);
    const {value, code} = await loadIntroduction(scope,undefined,false,product);
    if (scope !== currentScope || introduction !== operation) return;
    if (code === 'IDENTITY_REQUIRED') return reloadInvalidWorkspace();
    const baseline = parseIntroduction(value);
    if (baseline) {
      editsAwaitingRestoredBaseline.delete('introduction');
      // Other modules may have been edited while Introduction was loading.
      if (entry?.scope === scope) {
        const saved={...entry.draft,introduction:introductionText(baseline)};
        if(!entry.dirtyModules.includes('introduction'))entry={...entry,draft:saved};
        else if(!moduleIsDirty(entry.draft,'introduction',saved)){
          entry={...entry,dirtyModules:entry.dirtyModules.filter(module=>module!=='introduction')};
        }
      }
      const pending=recoveryEnabled?readMarker(scope,'introduction'):undefined;
      if(pending?.siteId===baseline.siteId)return setIntroduction({scope,state:'ready',baseline,pending,outcome:'unknown'});
      return setIntroduction({scope, state:'ready', baseline});
    }
    setIntroduction({scope, state: value?.state === 'no-site' ? 'no-site' :
      code === 'BUSINESS_DENIED' ? 'denied' : code === 'SESSION_REFRESH_REQUIRED' ? 'session-expiring' : code === 'NOT_CONFIGURED' ? 'unavailable' :
      code === 'UNSUPPORTED_INTRODUCTION' ? 'unsupported' : 'read-error'});
  }
  const readInitial=useEffectEvent(()=>{if(!read())void refresh();});
  useEffect(()=>{readInitial();},[scope,enabled,recoveryEnabled,restored]);
  async function save() {
    const previous = read();
    if (!scope || scope !== currentScope || previous?.state !== 'ready' ||
        previous.outcome === 'saving' || previous.outcome === 'conflict' || previous.outcome === 'advanced') return;
    const baseline = introductionText(previous.baseline);
    const text = entry?.scope === scope ? entry.draft.introduction : baseline;
    const pendingFromStorage=recoveryEnabled?readMarker(scope,'introduction'):undefined;
    const recovered=(!previous.attempt&&(previous.pending??pendingFromStorage))||undefined;
    if(recovered){
      if(recovered.siteId!==previous.baseline.siteId)return setIntroduction({...previous,outcome:'conflict'});
      const operation={...previous,pending:recovered,outcome:'saving'} as const;
      setIntroduction(operation);
      const {value,code}=await requestText('introduction-receipt','introduction',scope,recovered,product);
      if(scope!==currentScope)return;
      const saved=parseIntroduction(value?.draft);
      const confirmed=value?.state==='saved'&&value.requestId===recovered.requestId&&value.digest===recovered.digest&&
        saved?.siteId===recovered.siteId&&[recovered.expectedRevision,recovered.expectedRevision+1].includes(saved.revision);
      if(introduction!==operation){
        if(confirmed)clearLateIntroductionOriginal(scope,recovered);
        return;
      }
      if(code==='WORKSPACE_CHANGED')return reloadInvalidWorkspace();
      if(confirmed){
        clearMarker(scope,recovered);
        return acceptSavedIntroduction(scope,initial,previous.baseline,
          saved.revision<previous.baseline.revision?previous.baseline:saved,baseline,recoveryEnabled,true);
      }
      return setIntroduction({...previous,pending:recovered,outcome:code==='BUSINESS_DENIED'?'denied':
        code==='SESSION_REFRESH_REQUIRED'?'session-expiring':'unknown'});
    }
    if (!previous.attempt && baseline.zh === text.zh && baseline.en === text.en) return;
    let attempt;
    let pending=previous.pending;
    const lookup = !!previous.attempt && !previous.retryUnsent;
    try {
      attempt=previous.attempt??prepareIntroduction(previous.baseline,text,crypto.randomUUID());
      if(recoveryEnabled&&!lookup){
        pending={section:'introduction',siteId:attempt.body.siteId,requestId:attempt.body.command.request_id,
          expectedRevision:attempt.body.command.expected_draft_revision,digest:await attempt.digest};
        if(read()!==previous||scope!==currentScope)return;
        if(!reserveMarker(scope,pending)){
          const other=readMarker(scope,'introduction');
          return setIntroduction({...previous,attempt:undefined,pending:other,outcome:other?'unknown':'storage'});
        }
      }
    } catch {return setIntroduction({...previous,outcome:'invalid'});}

    const operation = {...previous, attempt, pending, outcome:'saving'} as const;
    setIntroduction(operation);
    const {value, code, beforeDispatch} = await loadIntroduction(scope, attempt, lookup,product);
    const saved = await parseSaveReceipt(value, attempt).catch(() => undefined);
    if (scope !== currentScope) return;
    if (introduction !== operation) {
      // Introduction supports no-change receipts. Its revision alone cannot
      // settle an original request. Honor only a verified receipt or a
      // definitive reply to the original POST, without reapplying its draft.
      if(pending&&(saved||(!lookup&&['REQUEST_CONFLICT','INVALID_INPUT'].includes(code??''))))
        clearLateIntroductionOriginal(scope,pending);
      return;
    }
    if (code === 'IDENTITY_REQUIRED') return reloadInvalidWorkspace();
    if (saved) {
      if(pending)clearMarker(scope,pending);
      return acceptSavedIntroduction(scope, initial, previous.baseline, saved, attempt.submitted, recoveryEnabled, lookup);
    }
    const outcome = code === 'REQUEST_CONFLICT' ? 'conflict' : code === 'DRAFT_ADVANCED' ? 'advanced' :
      code === 'SESSION_REFRESH_REQUIRED' ? 'session-expiring' :
      code === 'INVALID_INPUT' && !lookup ? 'invalid' :
      code === 'BUSINESS_DENIED' ? 'denied' : 'unknown';
    const unresolved = outcome === 'unknown' || (outcome === 'denied' && lookup) || outcome === 'session-expiring';
    const retryUnsent=outcome==='session-expiring'&&!lookup&&beforeDispatch===true;
    if(pending&&(!unresolved||retryUnsent))clearMarker(scope,pending);
    setIntroduction({...previous,outcome,attempt:unresolved?attempt:undefined,
      pending:unresolved&&!retryUnsent?pending:undefined,retryUnsent});
  }
  return {state, refresh, save};
}

// Reserve the receipt locator before dispatch. Storage may be unavailable even
// for valid text. A competing marker still takes precedence over a new write.
function reserveMarker(scope:string,key:PendingKey) {
  try {return recordPendingText(window.localStorage,scope,key);}
  catch {return false;}
}

function readMarker<S extends PendingSection>(scope:string,section:S) {
  try {return readPendingText(window.localStorage,scope,section);} catch {return undefined;}
}
function clearMarker(scope:string,key:PendingKey) {
  try {removePendingText(window.localStorage,scope,key);} catch { /* A later lookup can confirm it again. */ }
}

function clearLateIntroductionOriginal(scope:string,settled:PendingKey<'introduction'>) {
  clearMarker(scope,settled);
  if(introduction?.scope!==scope||introduction.state!=='ready'||introduction.attempt||
    introduction.pending?.requestId!==settled.requestId)return;
  const pending=readMarker(scope,'introduction');
  setIntroduction({...introduction,pending,outcome:pending?'unknown':undefined});
}

function setTextState(section: TextSection, value: TextPersistence) {
  textDrafts=new Map(textDrafts).set(section,recovery?.conflicts[section]?{...value,phase:'conflict'}:value);
  updateDraftGuards();
  notify();
}

async function requestText(suffix: string, section: PendingSection, scope: string, body?: unknown, product=false) {
  const controller = new AbortController();
  const timeout = window.setTimeout(()=>controller.abort(),30_000);
  const headers={[workspaceScopeHeader]:scope};
  const options={credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal} as const;
  const headerScope=(response: Response)=>response.headers.get(workspaceScopeHeader)===scope;
  try {
    if(product){
      const check=await checkProductSession(scope);
      if(check==='changed'||scope!==currentScope)return {code:'WORKSPACE_CHANGED'};
      if(check!=='confirmed'||controller.signal.aborted)return {code:'SESSION_REFRESH_REQUIRED',beforeDispatch:true};
    }
    const response=await fetch(resumeTextPath+'/'+suffix,{...options,headers:body===undefined?headers:
      {...headers,'Content-Type':'application/json'},method:body===undefined?'GET':'POST',
      ...(body===undefined?{}:{body:JSON.stringify(body)})});
    const value=await response.json() as {code?: string; state?: string; requestId?:string; digest?:string; snapshot?:unknown;draft?:unknown};
    if(value?.code==='IDENTITY_REQUIRED'||value?.code==='WORKSPACE_CHANGED')return {code:'WORKSPACE_CHANGED'};
    if(value?.code==='SESSION_REFRESH_REQUIRED')return {code:'SESSION_REFRESH_REQUIRED',beforeDispatch:true};
    if(!headerScope(response))return {code:'BUSINESS_UNAVAILABLE'};
    if(!response.ok)return {code:value?.code ?? 'BUSINESS_UNAVAILABLE'};
    const check=await fetch(section==='introduction'?introductionPath:resumeTextPath+'/'+section,{...options,method:'HEAD',headers});
    if(check.status===401||check.status===409)return {code:'WORKSPACE_CHANGED'};
    if(check.headers.get('X-Workspace-Session-Renewal')==='required')return {code:'SESSION_REFRESH_REQUIRED'};
    if(!check.ok||!headerScope(check))return {code:'BUSINESS_UNAVAILABLE'};
    return {value};
  } catch {return {code:'BUSINESS_UNAVAILABLE'};}
  finally {window.clearTimeout(timeout);}
}

function withSavedText(draft: LocalDraft, states: ReadonlyMap<TextSection,TextPersistence>) {
  for(const [section,state] of states) {
    if(state.snapshot) draft=applyTextContent(draft,section,state.snapshot.content);
  }
  return draft;
}

function textContentMatches(section: TextSection, draft: LocalDraft, content: TextSnapshot['content']) {
  return JSON.stringify(textContent(section,draft))===JSON.stringify(content);
}

function useTextPersistence(scope: string | undefined, section: TextSection | undefined, initial: LocalDraft) {
  const product=usePreviewCapabilities().productText;
  const read=()=>section&&scope===currentScope ? textDrafts.get(section) : undefined;
  const state=useSyncExternalStore(subscribe,read,()=>undefined);
  const savedStates=useSyncExternalStore(subscribe,()=>scope&&scope===currentScope?textDrafts:undefined,()=>undefined);
  const restored=useRestoreSequence();
  const valid=(generation: number)=>scope===currentScope&&operationSequence===generation;

  const apply = (section: TextSection, snapshot: TextSnapshot, pending?: TextReceiptKey, submitted?: TextSnapshot['content']) => {
    const nextState={snapshot,phase:pending?'saved':'ready'} as const;
    const previousEntry=entry?.scope===scope?entry:undefined;
    if(scope && (previousEntry || submitted!==undefined)){
      const previous=textDrafts.get(section)?.snapshot;
      const lastIntroduction=introduction?.scope===scope&&introduction.state==='ready' ? introductionText(introduction.baseline) : initial.introduction;
      const oldBaseline=withSavedText({...initial,introduction:lastIntroduction},textDrafts);
      let draft=previousEntry?.draft??oldBaseline;
      try {
        // Compare the section's wire content, excluding titles saved in Site text.
        // While a save is pending, the submitted values distinguish later edits
        // from the changes being confirmed, even if the local draft was cleared.
        const reference=submitted??previous?.content??textContent(section,oldBaseline);
        const keepEdit=submitted===undefined&&!previous&&previousEntry?.dirtyModules.includes(section);
        if(!keepEdit&&textContentMatches(section,draft,reference))
          draft=applyTextContent(draft,section,snapshot.content);
      } catch { /* Preserve invalid in-progress input for correction. */ }
      const baseline=applyTextContent(oldBaseline,section,snapshot.content);
      const dirtyModules=draftDirtyModules(draft,baseline,section);
      const guideOverrides={...previousEntry?.guideOverrides};
      if(!dirtyModules.includes(section)) delete guideOverrides[section];
      entry=dirtyModules.length||Object.keys(guideOverrides).length?
        {scope,draft,dirtyModules,guideOverrides,reviews:{...previousEntry?.reviews,
          [section]:dirtyModules.includes(section)?previousEntry?.reviews[section]:noReviews}}:undefined;
    }
    if(pending&&scope){
      clearMarker(scope,pending);
      const remaining=readMarker(scope,section);
      if(remaining?.siteId===snapshot.siteId)return setTextState(section,{phase:'unknown',snapshot,pending:remaining});
    }
    setTextState(section,nextState);
  };

  async function refresh() {
    if(!section||!scope||scope!==currentScope||read()?.phase==='loading')return;
    const generation=operationSequence;
    setTextState(section,{phase:'loading'});
    const {value,code}=await requestText(section,section,scope,undefined,product);
    if(!valid(generation))return;
    if(code==='WORKSPACE_CHANGED')return reloadInvalidWorkspace();
    const snapshot=parseTextSnapshot(value,section);
    if(snapshot) {
      const pending=readMarker(scope,section);
      if(pending?.siteId===snapshot.siteId) {
        apply(section,snapshot);
        return setTextState(section,{phase:'unknown', snapshot,pending});
      }
      return apply(section,snapshot);
    }
    setTextState(section,{phase:value?.state==='no-site'?'no-site':code==='SESSION_REFRESH_REQUIRED'?'renewal':
      code==='BUSINESS_DENIED'?'denied':'failure'});
  }
  const readInitial=useEffectEvent(()=>{if(section&&!read())void refresh();});
  useEffect(()=>{readInitial();},[scope,section,restored]);

  async function save(page?:EditorModule) {
    const previous=read();
    if(!section||!scope||scope!==currentScope||!previous?.snapshot||previous.phase==='saving'||previous.phase==='conflict')return;
    const generation=operationSequence;
    const snapshot=previous.snapshot;
    let pending=previous.pending??readMarker(scope,section);
    const lookup=!!pending;
    let submitted=previous.submitted;
    let payload: unknown=pending;
    if(!pending){
      const baseline=withSavedText(initial,textDrafts);
      const current=entry?.scope===scope?entry.draft:baseline;
      const draft=page?copyPageDraft(baseline,current,page,section):current;
      let command;
      try {
        command=textCommand({siteId:snapshot.siteId,section,requestId:crypto.randomUUID(),
          expectedRevision:snapshot.revision,content:textContent(section,draft)});
        if(JSON.stringify(command.content)===JSON.stringify(snapshot.content))return;
        pending={siteId:command.siteId,section,requestId:command.requestId,expectedRevision:command.expectedRevision,
          digest:await textCommandDigest(command)};
        if(!valid(generation)||read()!==previous)return;
        if(!reserveMarker(scope,pending)){
          const existing=readMarker(scope,section);
          return setTextState(section,{phase:existing?'unknown':'storage',snapshot,pending:existing});
        }
        payload=command;
        submitted=command.content;
      } catch {if(valid(generation))setTextState(section,{phase:'invalid',snapshot});return;}
    }
    if(pending.siteId!==snapshot.siteId)return setTextState(section,{phase:'conflict',snapshot});
    setTextState(section,{phase:'saving',snapshot,pending,submitted});
    const {code,value,beforeDispatch}=await requestText(lookup?'operation':'save',section,scope,payload,product);
    if(!valid(generation))return;
    if(code==='WORKSPACE_CHANGED')return reloadInvalidWorkspace();
    const next=parseTextSnapshot(value?.snapshot,section);
    if(value?.state==='saved'&&value.requestId===pending.requestId&&value.digest===pending.digest&&
       next?.siteId===pending.siteId&&next.revision===pending.expectedRevision+1){
      if(next.revision>snapshot.revision)announceSavedPreviewChange(scope,'text');
      // A recovered historical receipt must never replace newer content fetched after reload.
      return apply(section,next.revision<snapshot.revision?snapshot:next,pending,submitted);
    }
    if(!lookup&&(['REQUEST_CONFLICT','INVALID_INPUT','BUSINESS_DENIED'].includes(code??'')||
        (code==='SESSION_REFRESH_REQUIRED'&&beforeDispatch))){
      clearMarker(scope,pending);
      return setTextState(section,{phase:code==='REQUEST_CONFLICT'?'conflict':code==='SESSION_REFRESH_REQUIRED'?'renewal':code==='BUSINESS_DENIED'?'denied':'invalid',snapshot});
    }
    setTextState(section,{phase:code==='BUSINESS_DENIED'?'denied':code==='SESSION_REFRESH_REQUIRED'?'renewal':'unknown',snapshot,pending,submitted});
  }
  let dirty=false;
  if(section && state?.snapshot && entry?.scope===scope && entry) {
    try {dirty=!textContentMatches(section,entry.draft,state.snapshot.content);}
    catch {dirty=moduleIsDirty(entry.draft,section,initial);}
  }
  return {state,savedStates,save,refresh,dirty};
}

export function readWorkspaceSnapshot(scope?:string) {
  return scope&&entry?.scope===scope?entry:undefined;
}
export function useWorkspaceScope(){return useContext(DraftScope);}

export function useWorkspaceSnapshot() {
  const scope=useWorkspaceScope();
  return useSyncExternalStore(subscribe,()=>readWorkspaceSnapshot(scope),()=>undefined);
}

export function useWorkspaceTitles(loadSaved = false) {
  const scope=useWorkspaceScope();
  const {text}=usePreviewCapabilities();
  const {savedStates}=useTextPersistence(scope,loadSaved&&text?'site-text':undefined,emptyDraft);
  useTextPersistence(scope,loadSaved&&text?'contact':undefined,emptyDraft);
  const local=useWorkspaceSnapshot();
  return useMemo(()=>local?.draft??(text&&savedStates?withSavedText(emptyDraft,savedStates):undefined),[local,text,savedStates]);
}

const appearanceMarker=(scope:string)=>'ecv:j5-appearance:'+scope;

function setAppearancePersistence(next:AppearancePersistence) {
  appearancePersistence=next;
  notify();
}

export function useWorkspaceAppearance(loadSaved=true) {
  const scope=useWorkspaceScope();
  const capabilities=usePreviewCapabilities();
  const canSaveAppearance=!!(capabilities.draftMetadata||capabilities.textRehearsal);
  const restored=useRestoreSequence();
  const appearance=useSyncExternalStore(subscribe,
    ()=>scope&&scope===currentScope?previewAppearance:defaultPreviewAppearance,()=>defaultPreviewAppearance);
  const state=useSyncExternalStore(subscribe,
    ()=>scope&&scope===currentScope&&canSaveAppearance?appearancePersistence:undefined,()=>undefined);
  const setAppearance=(next:PreviewAppearance)=>{
    if(!scope||scope!==currentScope||next===previewAppearance)return;
    previewAppearance=next;
    appearanceEditedLocally=true;
    notify();
  };
  async function refresh() {
    if(!canSaveAppearance||!scope||scope!==currentScope||appearancePersistence?.phase==='loading'||
      appearancePersistence?.phase==='saving'||appearancePersistence?.attempt)return;
    const generation=operationSequence, previous=previewAppearance;
    setAppearancePersistence({phase:'loading'});
    const result=await requestDraftMetadata(scope,appearancePath);
    if(scope!==currentScope||generation!==operationSequence)return;
    if(result.value?.code==='WORKSPACE_CHANGED'||result.status===401)return reloadInvalidWorkspace();
    try {
      if(result.status!==200||!result.match)throw Error('APPEARANCE_READ');
      const snapshot=parseAppearanceSnapshot(result.value);
      let attempt;
      try {
        const raw=sessionStorage.getItem(appearanceMarker(scope));
        if(raw)attempt=parseAppearanceCommand(JSON.parse(raw));
      } catch { /* Invalid local metadata is never dispatched. */ }
      const saved=snapshot.appearance??defaultPreviewAppearance;
      if(!appearanceEditedLocally&&previewAppearance===previous)previewAppearance=saved;
      appearanceEditedLocally=JSON.stringify(previewAppearance)!==JSON.stringify(saved);
      setAppearancePersistence({phase:attempt?.siteId===snapshot.siteId?'unknown':'ready',snapshot,
        attempt:attempt?.siteId===snapshot.siteId?attempt:undefined});
    } catch {setAppearancePersistence({phase:'failure'});}
  }
  const load=useEffectEvent(()=>{if(canSaveAppearance&&!appearancePersistence)void refresh();});
  useEffect(()=>{if(loadSaved)load();},[scope,canSaveAppearance,restored,loadSaved]);

  async function save() {
    const previous=appearancePersistence;
    const snapshot=previous?.snapshot;
    if(!canSaveAppearance||!scope||scope!==currentScope||!snapshot||previous.phase==='saving'||previous.phase==='conflict')return;
    const generation=operationSequence;
    const submitted=previewAppearance;
    let command=previous.attempt;
    const lookup=!!command;
    if(!command) {
      try {
        const normalized=parsePersistedAppearance(submitted);
        if(JSON.stringify(normalized)===JSON.stringify(snapshot.appearance??defaultPreviewAppearance))return;
        command=parseAppearanceCommand({siteId:snapshot.siteId,requestId:crypto.randomUUID(),
          expectedRevision:snapshot.revision,appearance:normalized});
        sessionStorage.setItem(appearanceMarker(scope),JSON.stringify(command));
      } catch {return setAppearancePersistence({phase:'failure',snapshot});}
    }
    setAppearancePersistence({phase:'saving',snapshot,attempt:command});
    const result=await requestDraftMetadata(scope,appearancePath,lookup?'/receipt':'',command);
    if(scope!==currentScope||generation!==operationSequence)return;
    if(result.value?.code==='WORKSPACE_CHANGED'||result.status===401)return reloadInvalidWorkspace();
    if(result.status===200&&result.match&&result.value?.state==='saved'&&result.value.requestId===command.requestId) {
      try {
        const next=parseAppearanceSnapshot(result.value.snapshot);
        if(next.siteId!==command.siteId||next.revision!==command.expectedRevision+1||
          JSON.stringify(next.appearance)!==JSON.stringify(command.appearance))throw Error('APPEARANCE_RECEIPT');
        sessionStorage.removeItem(appearanceMarker(scope));
        const confirmed=next.revision<snapshot.revision?snapshot:next;
        const saved=confirmed.appearance??defaultPreviewAppearance;
        if(previewAppearance===submitted&&!lookup)previewAppearance=saved;
        appearanceEditedLocally=JSON.stringify(previewAppearance)!==JSON.stringify(saved);
        return setAppearancePersistence({phase:'ready',snapshot:confirmed});
      } catch { /* Retain the original operation for a later check. */ }
    }
    if(!lookup&&result.status===409&&result.match) {
      try {sessionStorage.removeItem(appearanceMarker(scope));} catch { /* Keep local preference if removal fails. */ }
      return setAppearancePersistence({phase:'conflict',snapshot});
    }
    setAppearancePersistence({phase:'unknown',snapshot,attempt:command});
  }
  const dirty=!!state?.snapshot&&JSON.stringify(appearance)!==JSON.stringify(state.snapshot.appearance??defaultPreviewAppearance);
  const persistence=canSaveAppearance?{phase:state?.phase??'loading',dirty,save,refresh,hasAttempt:!!state?.attempt}:undefined;
  return [appearance,setAppearance,persistence] as const;
}

function acknowledgeWorkspaceReview(scope: string | undefined, owner: EditorModule, field: FieldKey) {
  const previous = entry;
  if (!previous || previous.scope !== scope || scope !== currentScope) return;
  const next = new Map(previous.reviews[owner]);
  const key = bilingualFieldKey(field);
  const review = next.get(key);
  if (!review?.pending) return;
  next.set(key, {...review, pending: false});
  entry = {...previous, reviews: {...previous.reviews, [owner]: next}};
  notify();
}

export function useWorkspaceDraft(initialDraft: LocalDraft, module: EditorModule, introductionEnabled = false, resumeTextEnabled = false) {
  const scope = useContext(DraftScope);
  const recoveryEnabled=useContext(DraftRecoveryEnabled);
  const checkpoint=useSyncExternalStore(subscribe,()=>recoveryState,()=> 'waiting');
  const persistence = useIntroduction(scope, introductionEnabled, initialDraft, resumeTextEnabled);
  const saved = persistence.state?.state === 'ready' ? persistence.state.baseline : undefined;
  const introductionBaseline = useMemo(() => saved ? {...initialDraft, introduction: introductionText(saved)} : initialDraft, [initialDraft, saved]);
  const siteTextPersistence=useTextPersistence(scope,resumeTextEnabled?'site-text':undefined,introductionBaseline);
  const profileCopyPersistence=useTextPersistence(scope,resumeTextEnabled&&module==='contact'?'profile':undefined,introductionBaseline);
  const activeTextPersistence=useTextPersistence(scope,resumeTextEnabled&&module!=='site-text'&&isTextSection(module)?module:undefined,
    introductionBaseline);
  const textPersistence=module==='site-text'?siteTextPersistence:activeTextPersistence;
  const siteTextReady=!resumeTextEnabled||!!siteTextPersistence.state?.snapshot;
  const initial=useMemo(()=>textPersistence.savedStates?withSavedText(introductionBaseline,textPersistence.savedStates):introductionBaseline,
    [introductionBaseline,textPersistence.savedStates]);
  const read = () => scope && entry?.scope === scope ? entry : undefined;
  const snapshot = useWorkspaceSnapshot();
  const draft = snapshot?.draft ?? initial;
  const dirtyModules = snapshot?.dirtyModules ?? noDirtyModules;
  const modified = useMemo(() => modifiedEditorFields(draft, initial, dirtyModules), [draft, initial, dirtyModules]);
  const baseline = useMemo(() => collectEditorFields(initial, module), [initial, module]);
  const current = useMemo(() => collectEditorFields(draft, module), [draft, module]);
  const siteBaseline = useMemo(() => collectEditorFields(initial, 'site-text'), [initial]);
  const siteCurrent = useMemo(() => collectEditorFields(draft, 'site-text'), [draft]);
  const update = (change: (previous: LocalDraft) => LocalDraft|undefined, undo = false, owner = module, wholeOwner = true) => {
    if (!scope || scope !== currentScope || (recoveryEnabled&&recoveryState==='waiting')) return;
    const previous = read();
    const before = previous?.draft ?? initial;
    const next = change(before);
    if(!next)return;
    draftEditSequence++;
    // A storage error describes a specific unsent edit. Do not carry it into
    // a new edit or undo, and never clear pending or uncertain requests here.
    if(owner==='introduction'&&introduction?.state==='ready'&&introduction.outcome==='storage')
      introduction={...introduction,outcome:undefined};
    if(isTextSection(owner)){
      const state=textDrafts.get(owner);
      if(state?.phase==='storage')textDrafts=new Map(textDrafts).set(owner,{...state,phase:'ready'});
    }
    const nextDirty = draftDirtyModules(next,initial,undo&&wholeOwner?owner:undefined);
    const guideOverrides = updateGuideOverrides(previous?.guideOverrides ?? noGuideOverrides, before, next, owner, undo);
    if (!nextDirty.length && !Object.keys(guideOverrides).length) {
      entry = undefined;
      updateDraftGuards();
      notify();
      return;
    }
    const reviews = {...previous?.reviews};
    reviews[owner] = nextDirty.includes(owner) ? reviewChanges(collectEditorFields(before, owner),
      collectEditorFields(next, owner), collectEditorFields(initial, owner), reviews[owner] ?? noReviews).reviews : noReviews;
    entry = {scope, draft: nextDirty.length ? next : initial, dirtyModules: nextDirty, guideOverrides, reviews};
    updateDraftGuards();
    notify();
  };
  const acknowledge = (owner: EditorModule, field: FieldKey) => acknowledgeWorkspaceReview(scope,owner,field);
  const guideOverrides = snapshot?.guideOverrides ?? noGuideOverrides;
  const feedback = (owner: EditorModule, baseline: ReturnType<typeof collectEditorFields>, current: ReturnType<typeof collectEditorFields>) => ({
    baseline, current, reviews: snapshot?.reviews[owner] ?? noReviews,
    acknowledge: (field: FieldKey) => acknowledge(owner, field),
    placeholder: (field: FieldKey, language: 'zh' | 'en' | 'shared') =>
      guideFieldCleared(guideOverrides, owner, field.field, language, field.item) ? undefined
        : guidePlaceholder(owner, field.field, language, field.item, draft),
  });
  const pageOwners = pageDraftOwners(module);
  const pageDirty = (owner: EditorModule) => moduleIsDirty(copyPageDraft(initial,draft,module,owner),owner,initial);
  const undo = () => {
    for(const owner of pageOwners) {
      const recoveredConflict=!!recovery?.conflicts[owner];
      update(current => copyPageDraft(current,initial,module,owner),true,owner,owner!=='profile'&&owner!=='site-text');
      if(recoveredConflict&&!entry?.dirtyModules.includes(owner)){
        if(owner==='introduction'&&introduction?.state==='ready')setIntroduction({...introduction,outcome:undefined});
        if(isTextSection(owner)){
          const state=textDrafts.get(owner);
          if(state?.phase==='conflict')setTextState(owner,{...state,phase:'ready'});
        }
      }
    }
  };
  const aiSnapshot=()=>draftEditSequence;
  const aiBaseline=(section:EditorModule=module)=>{
    if(section==='introduction'){
      return introduction?.scope===scope&&introduction?.state==='ready'?introduction.baseline:undefined;
    }
    return textDrafts.get(section)?.snapshot;
  };
  function applyAi(expected:{siteId:string;revision:number}|undefined,editSequence:number,change:(previous:LocalDraft)=>LocalDraft|undefined,section:EditorModule=module){
    if(!scope||scope!==currentScope||aiBaseline(section)!==expected||draftEditSequence!==editSequence)return false;
    let accepted=false;
    update(previous=>{
      const next=change(previous);
      accepted=!!next;
      return next;
    },false,section);
    return accepted;
  }
  return {scope, draft, recoveryEnabled, checkpoint, persistence, textPersistence, siteTextPersistence, profileCopyPersistence, update, undo, pageDirty, pageOwners,
    aiSnapshot, aiBaseline, applyAi, guideOverrides, dirtyModules, modified, fields: feedback(module, baseline, current),
    siteTextFields: feedback('site-text', siteBaseline, siteCurrent),siteTextReady,
    profileCopyFields: feedback('profile',collectEditorFields(initial,'profile'),collectEditorFields(draft,'profile'))};
}
