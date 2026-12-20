'use client';

import {createContext,useContext,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore,type KeyboardEvent,type ReactNode} from 'react';
import {watchAccountSession} from '../../lib/account/session-change';
import {submitAi,verifyAiWorkspace} from '../../lib/ai/browser-client';
import {bytes,maxInputBytes,parseAiCommand,parseSuggestion,sendsAiRequest,type AiAccessMode,type AiFailure,type AiLanguage} from '../../lib/ai/contract';
import {createInlineRequests,pausesInline,type InlineOutcome} from '../../lib/ai/inline-requests';
import {adoptAiDraft,aiDraftTarget,aiField,type AiBaseline,type AiDraftSnapshot,type DraftLocation} from '../../lib/ai/draft';
import {inlineExample,mockSuggestion} from '../../lib/ai/mock';
import {needsTranslationReview,translationSuggestionLabel} from '../../lib/ai/review-gate';
import {readAiRequest} from '../../lib/ai/pending';
import {translationPromptVersion} from '../../lib/ai/contract';
import {translationField} from '../../lib/ai/translation-fields';
import {readTranslation,subscribeTranslation} from '../../lib/ai/translation-preference';
import {WorkspaceLink} from './workspace-link';
import {useAiBrowserScope} from './ai-browser-scope';
import {hasSmartTranslation} from '../../lib/ai/browser-preferences';
import {AiEditorContext} from './ai-editor';
import {FileDialog} from './local-file-dialog';
import {useUiLocale} from './ui-locale';
import {useAiMode,useWorkspaceScope} from './workspace-draft';

const debounceMs=1000;
type Field=HTMLInputElement|HTMLTextAreaElement;
type Request={before:AiDraftSnapshot;source:AiLanguage;editSequence:number;basis:AiBaseline|undefined};
type Candidate=Request&{text:string;notes?:string[]};
const other=(locale:AiLanguage):AiLanguage=>locale==='zh'?'en':'zh';

const InlineContext=createContext<{
  requests:ReturnType<typeof createInlineRequests>;enabled:boolean;scope?:string;mode:AiAccessMode;
  report:(state:AiFailure|undefined)=>void;
  autoAllowed:()=>boolean;
}|null>(null);

export function InlineTranslation({module,children}:{module:string;children:ReactNode}){
  const mode=useAiMode(),scope=useWorkspaceScope();
  return <ScopedInline key={scope+'-'+mode} scope={scope} mode={mode} module={module}>{children}</ScopedInline>;
}
function ScopedInline({module,scope,mode,children}:{
  module:string;scope?:string;mode:AiAccessMode;children:ReactNode;
}){
  const {locale}=useUiLocale(),t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const {account,automatic}=useAiBrowserScope();
  const sessionEnabled=useSyncExternalStore(subscribeTranslation,()=>readTranslation(scope),()=>false);
  const enabled=mode==='owner'?automatic:sessionEnabled;
  const [status,setStatus]=useState<AiFailure>();
  const [requests]=useState(createInlineRequests);
  const [activeChoice,setActiveChoice]=useState(enabled);
  const paused=activeChoice===enabled&&pausesInline(status);
  useLayoutEffect(()=>{
    function invalidate(){requests.clear();setStatus('workspace-changed');}
    const stop=watchAccountSession(invalidate,true);
    window.addEventListener('pagehide',invalidate);
    return ()=>{requests.clear();stop();window.removeEventListener('pagehide',invalidate);};
  },[requests]);
  useLayoutEffect(()=>()=>requests.clear(),[module,requests]);
  useLayoutEffect(()=>{
    if(!enabled)requests.clear();
  },[enabled,requests]);
  if(activeChoice!==enabled){setActiveChoice(enabled);setStatus(undefined);}
  const active=enabled&&!!scope&&mode!=='closed';
  const context=useMemo(()=>({enabled:active&&!paused,mode,scope,requests,report:setStatus,
    autoAllowed:()=>mode!=='owner'||hasSmartTranslation(account)}),[active,paused,mode,scope,requests,account]);
  return <InlineContext.Provider value={context}>
    {children}
    {active&&status&&<p className="inline-translation-notice" role="status">
      {status==='quota'||status==='rate-limited'?t('已达到翻译额度，可继续手动编辑。','Translation limit reached. You can still edit.'):
        status==='denied'?t('当前无翻译资格，可继续手动编辑。','Translation access is unavailable. You can still edit.'):
        status==='workspace-changed'?t('工作区已变化。','Workspace changed.'):
        t('暂无新译文建议。','No new translation suggestion.')}
      {(status==='pending'||status==='unknown'||status==='timeout')&&<WorkspaceLink href="/dashboard/ai">
        {t('在 AI 助手中核对请求','Check the request in AI assistant')}</WorkspaceLink>}
    </p>}
  </InlineContext.Provider>;
}
export function useInlineTranslation(section:DraftLocation['section']|undefined,item:string|undefined,field:DraftLocation['field']|undefined,
  before:AiDraftSnapshot,disabled:boolean){
  const inline=useContext(InlineContext),editor=useContext(AiEditorContext);
  const [candidate,setCandidate]=useState<Candidate>();
  const [confirming,setConfirming]=useState(false);
  const [problem,setProblem]=useState(false);
  const job=useRef<{timer?:ReturnType<typeof setTimeout>;version:number}>({version:0});
  const dismissed=useRef<{source:AiLanguage;text:string}|undefined>(undefined);
  const adopting=useRef<AbortController|null>(null);
  const composing=useRef<{source:AiLanguage;original:string}|null>(null),restoreFocus=useRef<HTMLElement|null>(null);
  const rule=translationField(section,field);
  const enabled=Boolean(rule&&inline?.enabled&&editor&&!disabled);
  const zh=before.zh,en=before.en;

  useLayoutEffect(()=>{
    const state=job.current;
    return ()=>{clearTimeout(state.timer);state.version++;adopting.current?.abort();};
  },[enabled,item,section,field]);

  function invalidate(){
    clearTimeout(job.current.timer);
    adopting.current?.abort();
    job.current.version++;
    setCandidate(undefined);setConfirming(false);setProblem(false);
  }

  function edited(source:AiLanguage,next:string){
    if(!editor||!inline||!enabled||!section||!rule)return;
    invalidate();
    if(composing.current)return;
    const dismissedText=dismissed.current;
    if(dismissedText?.source===source&&dismissedText.text===next)return;
    dismissed.current=undefined;
    if(!next.trim()||bytes(next)>maxInputBytes||next.length>rule.maxLength)return;
    const values={zh,en,[source]:next};
    const location={section,item,field};
    if(!aiField(editor.draft,location))return;
    const basis=editor.baseline(section),editSequence=editor.editSequence(),target=other(source);
    const binding=aiDraftTarget(location,basis);
    if(sendsAiRequest(inline.mode)&&!binding)return;
    if(inline.mode==='example'&&next!==inlineExample(section,source,rule.format))return;
    const input={mode:'translate' as const,section,source,target,text:next,...(rule.format?{format:rule.format,limit:rule.maxLength}:{})};
    const key=JSON.stringify([location,binding,source,next,values[target],translationPromptVersion(input.format)]);
    const version=job.current.version;
    job.current.timer=setTimeout(async()=>{
      const isCurrent=()=>inline.autoAllowed()&&version===job.current.version&&editor.baseline(section)===basis&&editor.editSequence()===editSequence;
      if(!isCurrent())return;
      const cached=key?inline.requests.get(key):undefined;
      let output:InlineOutcome=cached??{text:''};
      if(!cached){
        output=await inline.requests.run(key,isCurrent,async signal=>{
          if(inline.mode==='example'){
            const suggestion=parseSuggestion(mockSuggestion(input),input);
            return suggestion?{text:suggestion.suggestion,notes:suggestion.facts_to_confirm}:{text:''};
          }
          if(!inline.scope)return {state:'denied'};
          if(readAiRequest(inline.scope))return {state:'pending'};
          if(!inline.autoAllowed())return {text:''};
          const targetDigest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(values[target]))),
            byte=>byte.toString(16).padStart(2,'0')).join('');
          if(signal.aborted||!isCurrent())return {text:''};
          const command=parseAiCommand({mode:'translate',section,source,target,text:next,binding,targetDigest,requestId:crypto.randomUUID()});
          if(!command)return {state:'invalid'};
          const reply=await submitAi(inline.scope,signal,command,inline.mode!=='owner',true);
          return reply.state==='ready'?{text:reply.data.suggestion,notes:reply.data.facts_to_confirm}:reply;
        });
      }
      if(version!==job.current.version)return;
      if('state' in output){inline.report(output.state);return;}
      if(output.text&&isCurrent()){
        inline.report(undefined);
        setCandidate({before:values,source,text:output.text,notes:output.notes,basis,editSequence});
      }
    },debounceMs);
  }

  const valid=enabled&&!!candidate&&candidate.before.zh===zh&&candidate.before.en===en&&!!section&&
    editor?.baseline(section)===candidate.basis&&editor?.editSequence()===candidate.editSequence;
  const suggestion=valid?candidate:undefined;
  function dismiss(){
    if(suggestion)dismissed.current={source:suggestion.source,text:suggestion.before[suggestion.source]};
    invalidate();
  }
  function refocus(){requestAnimationFrame(()=>restoreFocus.current?.isConnected&&restoreFocus.current.focus());}
  function close(){dismiss();refocus();}
  async function apply(){
    if(!suggestion||!editor||!section||!inline?.scope||adopting.current)return;
    if(sendsAiRequest(inline.mode)){
      const controller=new AbortController();
      adopting.current=controller;
      try{
        if(!await verifyAiWorkspace(inline.scope,AbortSignal.any([controller.signal,AbortSignal.timeout(5000)]))){
          dismiss();inline.report('workspace-changed');return;
        }
        if(controller.signal.aborted)return;
      }catch{
        if(!controller.signal.aborted){dismiss();inline.report('unavailable');}
        return;
      }finally{adopting.current=null;}
    }
    const accepted=editor.adopt(suggestion.basis,suggestion.editSequence,
      draft=>adoptAiDraft(draft,{section,item,field},suggestion.before,other(suggestion.source),suggestion.text),section);
    if(accepted){invalidate();if(confirming)refocus();}
    else{dismiss();setProblem(true);}
  }
  function review(trigger:HTMLElement,showFullText=false){
    if(!suggestion)return;
    if(!showFullText&&!needsTranslationReview(suggestion.before[other(suggestion.source)],suggestion.text,suggestion.notes)){void apply();return;}
    restoreFocus.current=trigger;setConfirming(true);
  }
  function key(event:KeyboardEvent<Field>,source:AiLanguage){
    if(!suggestion||composing.current||event.nativeEvent.isComposing||event.keyCode===229||
      event.altKey||event.metaKey||event.ctrlKey||event.shiftKey)return;
    if(event.key==='Escape'){event.preventDefault();dismiss();return;}
    if(event.key!=='Tab'||suggestion.source===source)return;
    if(needsTranslationReview(suggestion.before[source],suggestion.text,suggestion.notes))event.preventDefault();
    review(event.currentTarget);
  }
  return {
    suggestion,confirming,problem,apply,review,close,key,edited,mode:inline?.mode??'closed' as const,
    start(source:AiLanguage){composing.current={source,original:before[source]};invalidate();},
    end(source:AiLanguage,next:string){
      const composition=composing.current;
      composing.current=null;
      if(composition?.source===source&&composition.original!==next)edited(source,next);
    },
  };
}

export function TranslationSuggestion({control,language}:{
  control:ReturnType<typeof useInlineTranslation>;language:AiLanguage;
}){
  const {locale}=useUiLocale(),t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const {suggestion}=control;
  if(!suggestion||suggestion.source===language)return null;
  const filled=Boolean(suggestion.before[language]);
  const needsReview=needsTranslationReview(suggestion.before[language],suggestion.text,suggestion.notes);
  const label=translationSuggestionLabel(control.mode,locale,needsReview);
  return <>
    <button type="button" className="inline-translation-chip" aria-label={label}
      aria-haspopup={needsReview?'dialog':undefined}
      onClick={event=>control.review(event.currentTarget)}>
      <span>{filled?t('译文','View'):'Tab'}</span>
    </button>
    {control.confirming&&<FileDialog title={filled?t('确认替换译文','Confirm translation replacement'):t('翻译建议','Suggested translation')} close={control.close} className="s412-ai-dialog">
      <div className="s412-ai-comparison">
        {filled&&<div><strong>{t('现有内容','Current text')}</strong><p lang={language}>{suggestion.before[language]}</p></div>}
        <div><strong>{t('翻译建议','Suggested translation')}</strong><p lang={language}>{suggestion.text}</p></div>
      </div>
      {!!suggestion.notes?.length&&<div>
        <strong>{t('待核实','To verify')}</strong>
        <ul>{suggestion.notes.map((note,index)=><li key={index}>{note}</li>)}</ul>
      </div>}
      <div className="s412-ai-actions">
        <button type="button" className="media-button" data-dialog-focus onClick={control.close}>{t('取消','Cancel')}</button>
        <button type="button" className="media-button media-button-primary" onClick={control.apply}>{filled?t('确认替换','Replace text'):t('采用翻译','Apply translation')}</button>
      </div>
    </FileDialog>}
  </>;
}
