'use client';

import {createContext,useContext,useId,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore,type KeyboardEvent,type ReactNode} from 'react';
import {watchAccountSession} from '../../lib/account/session-change';
import {reconcileAi,submitAi,verifyAiWorkspace} from '../../lib/ai/browser-client';
import {bytes,maxInputBytes,maxSuggestionLength,parseAiCommand,parseSuggestion,aiSections,type AiFailure,type AiLanguage} from '../../lib/ai/contract';
import {createInlineRequests,pausesInline,type InlineOutcome} from '../../lib/ai/inline-requests';
import {adoptAiDraft,aiDraftTarget,type AiBaseline,type AiDraftSnapshot,type DraftLocation} from '../../lib/ai/draft';
import {inlineExample,mockSuggestion} from '../../lib/ai/mock';
import {readAiRequest,subscribeAiRequests} from '../../lib/ai/pending';
import {translationPromptVersion} from '../../lib/ai/contract';
import {AiEditorContext} from './ai-editor';
import {FileDialog} from './local-file-dialog';
import {useUiLocale} from './ui-locale';
import {useAiMode,useWorkspaceScope} from './workspace-draft';

const debounceMs=1500;
type Field=HTMLInputElement|HTMLTextAreaElement;
type Request={before:AiDraftSnapshot;source:AiLanguage;editSequence:number;basis:AiBaseline|undefined};
type Candidate=Request&{text:string};
const other=(locale:AiLanguage):AiLanguage=>locale==='zh'?'en':'zh';

const InlineContext=createContext<{
  requests:ReturnType<typeof createInlineRequests>;enabled:boolean;scope?:string;mode:'example'|'mock'|'closed';
  report:(state:AiFailure)=>void;
}|null>(null);

export function InlineTranslation({module,children}:{module:string;children:ReactNode}){
  const mode=useAiMode(),scope=useWorkspaceScope();
  return <ScopedInline key={scope+'-'+mode} scope={scope} mode={mode} module={module}>{children}</ScopedInline>;
}
function ScopedInline({module,scope,mode,children}:{
  module:string;scope?:string;mode:'example'|'mock'|'closed';children:ReactNode;
}){
  const {locale}=useUiLocale(),t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const [enabled,setEnabled]=useState(false);
  const [consent,setConsent]=useState(false);
  const [status,setStatus]=useState<AiFailure>();
  const [checking,setChecking]=useState(false);
  const switchId=useId(),trigger=useRef<HTMLButtonElement>(null);
  const reconciliation=useRef<AbortController|null>(null);
  const [requests]=useState(createInlineRequests);
  const enabledNow=enabled&&!!scope&&mode!=='closed';
  const blocked=pausesInline(status);
  useLayoutEffect(()=>{
    function invalidate(){
      reconciliation.current?.abort();
      requests.clear();setEnabled(false);setConsent(false);setStatus('workspace-changed');
    }
    const stop=watchAccountSession(invalidate,true);
    window.addEventListener('pagehide',invalidate);
    return ()=>{reconciliation.current?.abort();requests.clear();stop();window.removeEventListener('pagehide',invalidate);};
  },[requests]);
  useLayoutEffect(()=>()=>requests.clear(),[module,requests]);
  const context=useMemo(()=>({enabled:enabledNow&&!blocked,mode,scope,requests,report:setStatus}),[enabledNow,blocked,mode,scope,requests]);
  function closeConsent(){
    setConsent(false);
    requestAnimationFrame(()=>trigger.current?.focus());
  }
  async function check(){
    if(!scope||reconciliation.current)return;
    const pending=readAiRequest(scope);
    if(!pending)return;
    const controller=new AbortController();
    reconciliation.current=controller;
    setChecking(true);
    try{
      const state=await reconcileAi(scope,AbortSignal.any([controller.signal,AbortSignal.timeout(10_000)]),pending);
      if(!controller.signal.aborted)setStatus(state);
    }finally{reconciliation.current=null;setChecking(false);}
  }
  const pending=useSyncExternalStore(subscribeAiRequests,()=>mode==='mock'&&scope?readAiRequest(scope):undefined,()=>undefined);
  const demoSection=aiSections.find(section=>section===module);
  return <InlineContext.Provider value={context}>
    {!!scope&&mode!=='closed'&&<div className="inline-translation-toolbar">
      <button ref={trigger} className="media-button" type="button" role="switch" aria-checked={enabledNow} aria-describedby={switchId}
        onClick={()=>{
          if(enabledNow){requests.clear();setEnabled(false);setStatus(undefined);}
          else setConsent(true);
        }}>{t('智能翻译','Smart translation')}</button>
      <span id={switchId}>{mode==='example'?t('合成示例','Synthetic examples'):t('合成验收','Synthetic test mode')}</span>
      {status&&<span role="status">{status==='quota'||status==='rate-limited'?
        t('暂无法生成翻译，仍可手动编辑。','Translation limit reached. Manual editing is available.'):
        status==='result-unavailable'?t('原请求已结束，译文无法恢复。','The original request ended. Its suggestion cannot be recovered.'):
        status==='denied'?t('当前没有翻译资格，仍可手动编辑。','Translation access is unavailable. You can still edit manually.'):
        status==='workspace-changed'?t('工作区已变化。','Workspace changed.'):
        status==='pending'||status==='unknown'||status==='timeout'?
          t('请核对原翻译请求。','Check the original translation request.'):
          t('暂时没有新的翻译建议。','No new translation suggestion is available.')}</span>}
      {pending&&<button type="button" className="media-button" disabled={checking} onClick={()=>void check()}>
        {t('核对原翻译请求','Check original translation request')}</button>}
      {mode==='example'&&enabledNow&&demoSection&&<details className="inline-translation-examples">
        <summary>{t('尝试示例文本','Try sample text')}</summary>
        <p>{t('在对应字段中输入示例，稍等片刻即可看到译文。','Enter a sample in the matching field and wait for the translation.')}</p>
        {demoSection==='projects'&&<p>{t('项目名称','Project name')} · {inlineExample(demoSection,'zh','title')} / {inlineExample(demoSection,'en','title')}</p>}
        <p lang="zh-CN">{inlineExample(demoSection,'zh')}</p>
        <p lang="en">{inlineExample(demoSection,'en')}</p>
      </details>}
      {consent&&<FileDialog title={t('开启智能翻译','Enable smart translation')} close={closeConsent} className="s412-ai-dialog">
        <p>{mode==='example'?
          t('示例仅识别固定的合成文本，个人内容不会发送。','Examples recognize fixed synthetic text. Personal content is not sent.'):
          t('适用字段中的当前输入会提交给合成服务。真实启用后会发送给 AI 处理并消耗额度。','Eligible text is sent to the synthetic service. When live AI is enabled, selected text will be processed by AI and use quota.')}</p>
        <p>{t('译文是建议。确认后才会进入未保存草稿。','Translations are suggestions. They enter your unsaved draft after you apply them.')}</p>
        <div className="s412-ai-actions">
          <button type="button" className="media-button" data-dialog-focus onClick={closeConsent}>{t('取消','Cancel')}</button>
          <button type="button" className="media-button media-button-primary" onClick={()=>{setEnabled(true);setStatus(undefined);closeConsent();}}>
            {t('开启','Enable')}</button>
        </div>
      </FileDialog>}
    </div>}
    {children}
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
  const enabled=Boolean(section&&inline?.enabled&&editor&&!disabled);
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
    if(!editor||!inline||!enabled||!section)return;
    invalidate();
    if(composing.current)return;
    const dismissedText=dismissed.current;
    if(dismissedText?.source===source&&dismissedText.text===next)return;
    dismissed.current=undefined;
    if(!next.trim()||bytes(next)>maxInputBytes||next.length>(field==='title'?500:maxSuggestionLength))return;
    const values={zh,en,[source]:next};
    const location={section,item,field};
    const basis=editor.baseline(),editSequence=editor.editSequence(),target=other(source);
    const binding=aiDraftTarget(location,basis);
    if(inline.mode==='mock'&&!binding)return;
    if(inline.mode==='example'&&next!==inlineExample(section,source,field==='title'?'title':undefined))return;
    const input={mode:'translate' as const,section,source,target,text:next,...(field==='title'?{format:'title' as const}:{})};
    const key=inline.mode==='example'?JSON.stringify([location,binding,source,next,translationPromptVersion(input.format)]):undefined;
    const version=job.current.version;
    job.current.timer=setTimeout(async()=>{
      const isCurrent=()=>version===job.current.version&&editor.baseline()===basis&&editor.editSequence()===editSequence;
      if(!isCurrent())return;
      const cached=key?inline.requests.get(key):undefined;
      let output:InlineOutcome=cached?{text:cached}:{text:''};
      if(!cached){
        output=await inline.requests.run(key,isCurrent,async signal=>{
          if(inline.mode==='example')return {text:parseSuggestion(mockSuggestion(input),input)?.suggestion??''};
          if(!inline.scope)return {state:'denied'};
          if(readAiRequest(inline.scope))return {state:'pending'};
          const targetDigest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(values[target]))),
            byte=>byte.toString(16).padStart(2,'0')).join('');
          if(signal.aborted||!isCurrent())return {text:''};
          const command=parseAiCommand({mode:'translate',section,source,target,text:next,binding,targetDigest,requestId:crypto.randomUUID()});
          if(!command)return {state:'invalid'};
          const reply=await submitAi(inline.scope,signal,command);
          return reply.state==='ready'?{text:reply.data.suggestion}:reply;
        });
      }
      if(version!==job.current.version)return;
      if('state' in output){inline.report(output.state);return;}
      if(output.text&&isCurrent())
        setCandidate({before:values,source,text:output.text,basis,editSequence});
    },debounceMs);
  }

  const valid=enabled&&candidate?.before.zh===zh&&candidate.before.en===en;
  const suggestion=valid?candidate:undefined;
  function dismiss(){
    if(suggestion)dismissed.current={source:suggestion.source,text:suggestion.before[suggestion.source]};
    invalidate();
  }
  function refocus(){requestAnimationFrame(()=>restoreFocus.current?.isConnected&&restoreFocus.current.focus());}
  function close(){dismiss();refocus();}
  async function apply(){
    if(!suggestion||!editor||!section||!inline?.scope||adopting.current)return;
    if(inline.mode==='mock'){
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
      draft=>adoptAiDraft(draft,{section,item,field},suggestion.before,other(suggestion.source),suggestion.text));
    if(accepted){invalidate();if(confirming)refocus();}
    else{dismiss();setProblem(true);}
  }
  function review(trigger:HTMLElement,showFullText=false){
    if(!suggestion)return;
    if(!showFullText&&!suggestion.before[other(suggestion.source)]){void apply();return;}
    restoreFocus.current=trigger;setConfirming(true);
  }
  function key(event:KeyboardEvent<Field>,source:AiLanguage){
    if(!suggestion||composing.current||event.nativeEvent.isComposing||event.keyCode===229||
      event.altKey||event.metaKey||event.ctrlKey||event.shiftKey)return;
    if(event.key==='Escape'){event.preventDefault();dismiss();return;}
    if(event.key!=='Tab'||suggestion.source!==source)return;
    if(suggestion.before[other(source)])event.preventDefault();
    review(event.currentTarget);
  }
  return {
    suggestion,confirming,problem,apply,review,close,key,edited,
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
  const label=language==='en'?t('已有英文内容 · 查看翻译建议','Existing English · Review translation'):
    t('已有中文内容 · 查看翻译建议','Existing Chinese · Review translation');
  return <>
    {filled&&<p className="inline-translation-excerpt" lang={language}>{suggestion.text}</p>}
    <div className="inline-translation-actions">
      <span>{filled?t('Tab 查看','Tab to review'):t('Tab 采用','Tab to apply')}</span>
      <button type="button" className="dashboard-action dashboard-action-text"
        onClick={event=>control.review(event.currentTarget)}>{filled?label:t('采用翻译','Apply translation')}</button>
      {!filled&&suggestion.text.length>65&&<button type="button" className="dashboard-action dashboard-action-text"
        onClick={event=>control.review(event.currentTarget,true)}>{t('查看完整译文','Read full translation')}</button>}
    </div>
    {control.confirming&&<FileDialog title={filled?t('确认替换译文','Confirm translation replacement'):t('翻译建议','Suggested translation')} close={control.close} className="s412-ai-dialog">
      <div className="s412-ai-comparison">
        {filled&&<div><strong>{t('现有内容','Current text')}</strong><p lang={language}>{suggestion.before[language]}</p></div>}
        <div><strong>{t('翻译建议','Suggested translation')}</strong><p lang={language}>{suggestion.text}</p></div>
      </div>
      <div className="s412-ai-actions">
        <button type="button" className="media-button" data-dialog-focus onClick={control.close}>{t('取消','Cancel')}</button>
        <button type="button" className="media-button media-button-primary" onClick={control.apply}>{filled?t('确认替换','Replace text'):t('采用翻译','Apply translation')}</button>
      </div>
    </FileDialog>}
  </>;
}
