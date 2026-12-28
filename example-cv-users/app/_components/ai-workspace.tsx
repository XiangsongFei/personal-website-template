'use client';

import {useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import {watchAccountSession} from '../../lib/account/session-change';
import {reconcileAi,submitAi} from '../../lib/ai/browser-client';
import {forbiddenHeader,type ForbiddenDiagnostic} from '../../lib/ai/forbidden-diagnostic';
import {aiModes,aiSections,bytes,factKeys,maxInputBytes,parseAiCommand,
  type AiFailure,type AiLanguage,type AiMode,type AiSection,type AiSuggestion,type AiTarget} from '../../lib/ai/contract';
import {emptyFacts,exampleInput,inlineExample,mockSuggestion} from '../../lib/ai/mock';
import {visibleCharacterCount} from '../../lib/ai/input-length';
import {readAiRequest,rememberAiRequest,type PendingAiRequest} from '../../lib/ai/pending';
import type {AiDraftSnapshot} from '../../lib/ai/draft';
import {useAiMode,useWorkspaceScope} from './workspace-draft';
import {useUiLocale} from './ui-locale';
import {TranslationSettings} from './translation-settings';
import {useAiBrowserScope} from './ai-browser-scope';
import {acceptAiNotice,hasAiNotice} from '../../lib/ai/browser-preferences';
import {MediaMenu} from './media-menu';
import {translationField,type TranslationSection} from '../../lib/ai/translation-fields';
import './ai-workspace.css';

const modeLabel={refine:['内容优化','Refine'],generate:['内容生成','Generate'],translate:['双向翻译','Translate']} as const;
const sections={introduction:['个人介绍','Introduction'],experience:['工作经历','Experience'],projects:['项目经历','Projects']} as const;
const factLabels={organization:['公司或项目名称','Company or project name'],role:['实际角色','Actual role'],
  tools:['已使用工具','Tools used'],outcomes:['已确认成果','Confirmed outcomes']} as const;
const optionalFactKeys=factKeys.filter(key=>key!=='activities');
const activityHelp={
  introduction:['写下你实际做过的工作或承担过的职责。','Describe work you did or responsibilities you held.'],
  experience:['写下你在这段经历中亲自承担的工作。','Describe the work you personally did in this role.'],
  projects:['写下你在项目中负责的部分及实际完成的步骤。','Describe your contribution and the steps you completed.'],
} as const;
const languageLabel={zh:'中文',en:'English'};
const symbol={closed:['真实 AI 尚未开放。','Live AI is unavailable.'],invalid:['请检查输入和长度限制。','Check the input and its length.'],
  denied:['当前账户没有 AI 资格。','This account is not eligible for AI.'],'workspace-changed':['工作区已改变。','The workspace has changed.'],
  stale:['保存版本已变化，请重新检查字段。','The saved revision changed. Review the field again.'],
  'rate-limited':['请求过于频繁。','Too many requests.'],quota:['已达到当前额度。','The quota has been reached.'],
  pending:['此原请求仍在处理中。','This original request is still pending.'],
  concurrent:['本站已有待处理请求。','There is already a pending request for this site.'],
  conflict:['此请求编号已绑定其他输入。','This request ID belongs to different input.'],
  unavailable:['服务或预算核验暂不可用。','The service or budget check is unavailable.'],
  'provider-rate':['供应商暂时限流。','The provider is rate-limiting requests.'],'provider-error':['供应商未返回建议。','The provider did not return a suggestion.'],
  timeout:['供应商响应超时。请核对原请求。','The provider timed out. Check the original request.'],
  incomplete:['生成结果不完整。','The result was incomplete.'],'output-invalid':['生成结果未通过校验。','The result failed validation.'],
  unknown:['请求结果未知。请核对原请求，勿重复提交。','The result is unknown. Check the original request before submitting again.'],
  'result-unavailable':['原请求已结束。建议内容无法恢复。','The original request ended. Its suggestion cannot be recovered.'],
} as const satisfies Record<AiFailure,readonly [string,string]>;
export function AiWorkspace(){
  const {locale}=useUiLocale();
  return <section className="s412-ai" aria-labelledby="ai-title">
    <header className="s412-ai-heading">
      <div>
        <h1 id="ai-title">{locale==='zh'?'AI 助手':'AI assistant'}</h1>
        <p>{locale==='zh'?'优化简历表达、整理事实或翻译双语内容。':'Refine your résumé, draft from facts, or translate between Chinese and English.'}</p>
      </div>
    </header>
    <AiTask initialMode="refine" initialSection="introduction" initialSource={locale} binding={null}/>
  </section>;
}

export function AiTask({initialMode,initialSection,initialSource,binding,editor}:{
  initialMode:AiMode;initialSection:TranslationSection;initialSource:AiLanguage;binding:AiTarget|null;
  editor?:{before:AiDraftSnapshot;field:string;label:string;apply:(target:AiLanguage,suggestion:string)=>boolean};
}){
  const {locale}=useUiLocale(),zh=locale==='zh',t=(cn:string,en:string)=>zh?cn:en;
  const label=(pair:readonly [string,string])=>pair[zh?0:1];
  const ai=useAiMode(),scope=useWorkspaceScope(),isExample=ai==='example';
  const [mode,setMode]=useState(initialMode),[section,setSection]=useState(initialSection),[source,setSource]=useState(initialSource);
  const [text,setText]=useState(''),[facts,setFacts]=useState(emptyFacts);
  const [confirmed,setConfirmed]=useState(false),[checking,setChecking]=useState(false);
  const {account,acknowledged}=useAiBrowserScope();
  const canSubmit=isExample||(ai==='owner'?acknowledged:confirmed);
  const [pending,setPending]=useState<PendingAiRequest>();
  const requestInProgress=useRef(false);
  const [problem,setProblem]=useState<AiFailure>();
  const [forbidden,setForbidden]=useState<ForbiddenDiagnostic>();
  const [suggestion,setSuggestion]=useState<AiSuggestion>();
  const copyAttempt=useRef(0);
  const [copyStatus,setCopyStatus]=useState<'idle'|'copied'|'failed'>('idle'),[adopted,setAdopted]=useState(false),[conflict,setConflict]=useState(false);
  const [scenario,setScenario]=useState<'ready'|'quota'|'unavailable'>('ready');
  const live=useRef<AbortController|null>(null);
  const target=mode==='translate'?(source==='zh'?'en':'zh'):source;
  const rule=editor&&translationField(section,editor.field);
  const example=mode==='translate'&&editor?
    {mode,section,source,target,text:inlineExample(section,source,rule?.format),...(rule?.format?{format:rule.format,limit:rule.maxLength}:{})}:
    exampleInput(mode,section as AiSection,source);
  const sourceText=isExample&&example.mode!=='generate'?example.text:editor?.before[source]??text;
  const presentedFacts=isExample&&example.mode==='generate'?example.facts:facts;
  const input=mode==='generate'?{mode,section,source,target,facts:presentedFacts}:{mode,section,source,target,text:sourceText};
  const locked=checking||!!pending;
  // The server limit is independent of the number of displayed characters.
  const size=bytes(mode==='generate'?JSON.stringify(presentedFacts):sourceText);
  const characterCount=mode==='generate'?visibleCharacterCount(...factKeys.map(key=>presentedFacts[key])):
    visibleCharacterCount(sourceText);
  const sizeWarning=size>maxInputBytes?'over':size>=Math.ceil(maxInputBytes*0.9)?'near':undefined;
  const filledFacts=optionalFactKeys.filter(key=>presentedFacts[key].trim());
  const task=useRef<HTMLDivElement>(null);
  const activityNote=useId();
  const editorResult=Boolean(editor&&suggestion);
  const lastStage=useRef(false);

  useLayoutEffect(()=>{
    if(lastStage.current===editorResult)return;
    lastStage.current=editorResult;
    const element=task.current;
    if(!element)return;
    const body=element.querySelector('.s412-ai-body');
    if(body)body.scrollTop=0;
    element.querySelector<HTMLElement>(editorResult?'.s412-ai-result h2':'[data-dialog-focus]')?.focus({preventScroll:true});
  },[editorResult]);

  useEffect(()=>{
    const controller=new AbortController();
    live.current=controller;
    function invalidate(){
      controller.abort();
      if(scope)rememberAiRequest(scope);
      setPending(undefined);setConfirmed(false);setText('');setFacts(emptyFacts());
      setProblem('workspace-changed');setForbidden(undefined);setSuggestion(undefined);setChecking(false);copyAttempt.current++;setCopyStatus('idle');setAdopted(false);
    }
    const stop=watchAccountSession(invalidate,true);
    const hide=()=>controller.abort();
    function restore(event:PageTransitionEvent){if(event.persisted)window.location.reload();}
    window.addEventListener('pagehide',hide);
    window.addEventListener('pageshow',restore);
    if(scope&&ai!=='closed')queueMicrotask(()=>{if(!controller.signal.aborted)setPending(readAiRequest(scope));});
    return ()=>{controller.abort();stop();window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',restore);};
  },[scope,ai]);

  function clearResult(){setSuggestion(undefined);setConfirmed(false);setProblem(undefined);setForbidden(undefined);copyAttempt.current++;setCopyStatus('idle');setAdopted(false);setConflict(false);}
  async function submit(){
    const signal=live.current?.signal;
    if(!signal||signal.aborted||locked||requestInProgress.current||!scope||ai==='closed'||!(ai==='owner'?hasAiNotice(account):canSubmit))return;
    clearResult();
    if(isExample){
      if(scenario!=='ready'){setProblem(scenario);return;}
      setSuggestion(mockSuggestion(example));return;
    }
    requestInProgress.current=true;setChecking(true);
    try{
      const targetDigest=mode==='translate'&&editor?Array.from(new Uint8Array(
        await crypto.subtle.digest('SHA-256',new TextEncoder().encode(editor.before[target]))),
      byte=>byte.toString(16).padStart(2,'0')).join(''):undefined;
      if(signal.aborted)return;
      const command=parseAiCommand({requestId:crypto.randomUUID(),binding,...input,...(targetDigest?{targetDigest}:{})});
      if(!command){setProblem('invalid');return;}
      const result=await submitAi(scope,signal,command,ai!=='owner');
      if(signal.aborted)return;
      setPending(readAiRequest(scope));
      if(result.state==='ready')setSuggestion(result.data);
      else {setProblem(result.state);setForbidden(result.forbidden);}
    }finally{requestInProgress.current=false;if(!signal.aborted)setChecking(false);}
  }
  async function reconcile(){
    const signal=live.current?.signal;
    if(!signal||signal.aborted||!scope||!pending||checking||requestInProgress.current)return;
    requestInProgress.current=true;setChecking(true);
    try{
      const state=await reconcileAi(scope,signal,pending);
      if(!signal.aborted){setPending(readAiRequest(scope));setProblem(state);}
    }finally{requestInProgress.current=false;if(!signal.aborted)setChecking(false);}
  }
  function apply(value:string){
    if(!editor||live.current?.signal.aborted)return;
    if(!editor.apply(target,value)){setConflict(true);return;}
    setAdopted(true);
  }
  async function copy(value:string){
    const signal=live.current?.signal;
    if(!signal||signal.aborted)return;
    const attempt=++copyAttempt.current;
    setCopyStatus('idle');
    try{
      await navigator.clipboard.writeText(value);
      if(!signal.aborted&&attempt===copyAttempt.current)setCopyStatus('copied');
    }catch{
      if(!signal.aborted&&attempt===copyAttempt.current)setCopyStatus('failed');
    }
  }

  if(!scope||ai==='closed')return <p role="status">{t(...symbol.closed)}</p>;
  if(problem==='workspace-changed')return <p role="status">{t(...symbol['workspace-changed'])}</p>;
  const submitActions=<div className="s412-ai-actions">
    {pending?<button type="button" className="media-button" disabled={checking} onClick={()=>void reconcile()}>{t('核对原请求','Check original request')}</button>:
      <button type="button" className="media-button media-button-primary" disabled={checking||!canSubmit||!isExample&&size>maxInputBytes}
        data-dialog-focus={editor&&mode==='translate'?'':undefined} onClick={()=>void submit()}>
        {!editor&&suggestion?t('重新生成','Regenerate'):t('查看建议','Review suggestion')}
      </button>}
    {checking&&<span role="status">{t('正在等待结果…','Waiting for the result…')}</span>}
  </div>;
  const resultActions=suggestion&&<div className="s412-ai-actions">
    {editor&&<button type="button" className="media-button" onClick={clearResult}>{t('返回输入','Back to input')}</button>}
    {!!suggestion.suggestion&&<button type="button" className="media-button" onClick={()=>void copy(suggestion.suggestion)}>{t('复制建议','Copy suggestion')}</button>}
    {editor&&!!suggestion.suggestion&&<button type="button" className="media-button media-button-primary" disabled={adopted||conflict} onClick={()=>apply(suggestion.suggestion)}>
      {t('采用到未保存草稿','Apply to unsaved draft')}
    </button>}
    {!editor&&<button type="button" className="media-button" onClick={clearResult}>{t('清空结果','Clear result')}</button>}
    {!editor&&suggestion.change_notes.length>0&&<MediaMenu compact label={t('核对细节','Review details')}>
      <ul className="s412-ai-review-details">{suggestion.change_notes.map((value,i)=><li key={i}>{value}</li>)}</ul>
    </MediaMenu>}
    {copyStatus==='copied'&&<span role="status">{t('已复制','Copied')}</span>}
    {copyStatus==='failed'&&<span role="alert">{t('复制失败，请选中建议文字手动复制。','Couldn’t copy. Select the suggestion and copy it manually.')}</span>}
  </div>;
  const changeNotes=suggestion&&suggestion.change_notes.length>0&&
    <details className="s412-ai-change-notes"><summary>{t('修改说明','Change notes')}</summary>
      <ul>{suggestion.change_notes.map((value,i)=><li key={i}>{value}</li>)}</ul>
    </details>;
  const resultGuidance=suggestion&&<>
    <p className="s412-ai-note">{t('请核对事实、术语和个人与团队成果。','Verify the facts, terminology and attribution before using this text.')}</p>
    {!!suggestion.facts_to_confirm.length&&<><h3>{t('待补充或确认','Facts to confirm')}</h3>
      <ul>{suggestion.facts_to_confirm.map((value,i)=><li key={i}>{value}</li>)}</ul>
    </>}
    {editor&&changeNotes}
  </>;
  const extraFacts=mode==='generate'&&<div className="s412-ai-extra-area">
    <details className="s412-ai-extra">
      <summary>{t('补充更多信息（选填）','Add more information (optional)')}
        {filledFacts.length>0&&<span>{t(`已填写 ${filledFacts.length} 项`,`${filledFacts.length} filled`)}</span>}
      </summary>
      <div className="s412-ai-extra-fields">
        {optionalFactKeys.map(key=><label key={key}>{label(factLabels[key])}
          <textarea rows={1} value={presentedFacts[key]} readOnly={isExample} disabled={locked} maxLength={1800}
            onChange={event=>{setFacts(previous=>({...previous,[key]:event.target.value}));clearResult();}}/>
        </label>)}
      </div>
    </details>
    {filledFacts.length>0&&<dl className="s412-ai-fact-summary">{filledFacts.map(key=><div key={key}>
      <dt>{label(factLabels[key])}</dt><dd>{presentedFacts[key]}</dd>
    </div>)}</dl>}
  </div>;

  return <div className="s412-ai-task" ref={task} data-editor-task={editor?'true':undefined}
    data-editor-stage={editor?(editorResult?'result':'input'):undefined}>
    <div className="s412-ai-body">
    {!editorResult&&<div className="s412-ai-mode">
      <div className="s412-ai-source">
        <strong>{isExample?t('示例体验 · 不发送私人资料，不产生 AI 费用。','Sample mode · No personal data is sent and no AI charges apply.'):
          ai==='owner'?t('AI 使用额度','AI quota'):t('合成验收模式','Synthetic test mode')}</strong>
        <p>{isExample?t('真实 AI 尚未开放。当前仅提供固定合成示例，真实服务仍待单独验收。','Live AI is not enabled. Fixed examples are available while the live connection awaits verification.'):
          ai==='owner'?t('提交后，所选文本或确认的事实会发送给 OpenAI，并计入使用额度。','Submitting sends the selected text or confirmed facts to OpenAI and counts toward your quota.') :
          t('仅处理下方所示输入；当前使用 Mock，尚无真实模型调用。','Only the input shown below is processed. This mode uses a mock provider.')}</p>
      </div>
      {!editor&&<div className="s412-ai-menus" key={scope}>
      <div className="s412-ai-settings">
        <MediaMenu label={t('设置','Settings')} keepControlsOpen><TranslationSettings/></MediaMenu>
      </div>
      {isExample&&<div className="s412-ai-scenario">
        <MediaMenu label={t('示例体验选项','Example options')} keepControlsOpen>
        <label>{t('体验状态','Example outcome')}<select value={scenario} disabled={locked}
          onChange={event=>{setScenario(event.target.value as typeof scenario);clearResult();}}>
          <option value="ready">{t('正常','Success')}</option>
          <option value="quota">{t('额度用尽','Quota reached')}</option>
          <option value="unavailable">{t('服务不可用','Unavailable')}</option>
        </select></label>
        </MediaMenu>
      </div>}
      </div>}
    </div>}
    {!editor&&<div className="s412-ai-choices" role="group" aria-label={t('AI 功能','AI task')}>
      {aiModes.map(value=><button key={value} type="button" aria-pressed={mode===value} disabled={locked}
        onClick={()=>{setMode(value);clearResult();}}>{label(modeLabel[value])}</button>)}
    </div>}
    {editor&&<p className="s412-ai-target"><strong>{editor.label}</strong> · {mode==='translate'&&languageLabel[source]+' → '}{languageLabel[target]}</p>}
    {!editorResult&&<div className="s412-ai-controls">
      {!editor&&<label>{t('栏目','Section')}<select value={section} disabled={locked} onChange={event=>{setSection(event.target.value as AiSection);clearResult();}}>
        {aiSections.map(value=><option key={value} value={value}>{label(sections[value])}</option>)}
      </select></label>}
      {(!editor||mode!=='translate')&&<label>{mode==='translate'?t('翻译方向','Translation direction'):t('建议语言','Suggestion language')}
        <select value={source} disabled={locked} data-dialog-focus={editor&&mode!=='translate'?'':undefined} onChange={event=>{setSource(event.target.value as AiLanguage);clearResult();}}>
          <option value="zh">{mode==='translate'?'中文 → English':'中文'}</option><option value="en">{mode==='translate'?'English → 中文':'English'}</option>
        </select>
      </label>}
    </div>}
    <div className="s412-ai-columns">
    {!editorResult&&<div className="s412-ai-inputs">
    <div className="s412-ai-input-body">
    {mode==='generate'?<div className="s412-ai-facts">
      <label className="s412-ai-main-field"><span className="s412-ai-column-title">{t('你实际完成了哪些工作？','What work did you actually do?')}</span>
        <textarea rows={4} aria-describedby={activityNote} value={presentedFacts.activities} readOnly={isExample} disabled={locked} maxLength={1800}
          onChange={event=>{setFacts(previous=>({...previous,activities:event.target.value}));clearResult();}}/>
        <span className="s412-ai-note" id={activityNote}>{label(activityHelp[section as AiSection])} {t('只填写已确认的事实。','Include only facts you can confirm.')}</span>
      </label>
      {extraFacts}
    </div>:<label className="s412-ai-main-field"><span className="s412-ai-column-title">{isExample?t('示例原文','Example source'):t('本次准备发送的原文','Source text to submit')}</span>
      <textarea value={sourceText} rows={4} maxLength={4000} readOnly={isExample||!!editor} disabled={locked}
        onChange={event=>{setText(event.target.value);clearResult();}}/>
    </label>}
    {editor&&!suggestion&&<div className="s412-ai-original"><strong>{t('当前目标字段','Current target field')} · {languageLabel[target]}</strong>
      <p>{editor.before[target]||t('（空白）','(Empty)')}</p></div>}
    {!isExample&&<><p className="s412-ai-note">
        {characterCount!==undefined&&t(`正文 ${characterCount} 字`,`Entered text: ${characterCount} ${characterCount===1?'character':'characters'}`)}
        <span role="status" aria-atomic="true">{sizeWarning==='over'?
          t(`${characterCount===undefined?'':'。'}已超过输入大小上限，请缩短内容后再提交。`,
            `${characterCount===undefined?'':' · '}Input is over the size limit. Shorten the text before submitting.`):
          sizeWarning==='near'?t(`${characterCount===undefined?'':'。'}接近输入大小上限。`,
            `${characterCount===undefined?'':' · '}Approaching the input size limit.`):null}</span>
        {sizeWarning&&t(`（${size} / ${maxInputBytes} 字节）`,` (${size} / ${maxInputBytes} bytes)`)}
      </p>
      {ai==='owner'?(!acknowledged&&<div className="s412-ai-check">
        <p>{t('仅提交选定文字或已核实事实给 OpenAI，不要提交敏感资料。请求计入额度；采用建议不会自动保存或发布。自动翻译须另行开启。','Send only selected text or verified facts to OpenAI. Do not include sensitive information. Requests count toward usage. Applying a suggestion does not save or publish. Automatic translation is a separate opt-in.')}</p>
        <button type="button" className="media-button" disabled={locked||!account} onClick={()=>acceptAiNotice(account)}>{t('我已知悉','I understand')}</button>
      </div>):<label className="s412-ai-check"><input type="checkbox" checked={confirmed} disabled={locked}
        onChange={event=>setConfirmed(event.target.checked)}/>{t('确认只提交上方选定内容和已核实的事实。','Submit only the selected content and confirmed facts above.')}</label>}</>}
    {pending&&!checking&&<p className="s412-ai-note">{t('关闭页面不会确认上游已停止，也不会自动重发。','Closing the page does not confirm that processing stopped. Requests are never automatically resent.')}</p>}
    {problem&&<p role="alert" className="s412-ai-error">{label(symbol[problem])}</p>}
    {ai==='owner'&&problem==='provider-error'&&forbidden&&<div className="s412-ai-note" role="status">
      <p>{t('供应商拒绝访问（HTTP 403）。这不是本地额度提示。请勿重复提交，联系管理员核实权限或服务区域。','Provider access refused (HTTP 403). This is not a local quota warning. Do not resubmit; ask an administrator to verify permissions or service region.')}</p>
      <p>{t('脱敏诊断（供技术支持核对）','Redacted diagnostic (for technical support)')}: <code style={{overflowWrap:'anywhere'}}>{forbiddenHeader(forbidden)}</code></p>
    </div>}
    </div>
    {!editor&&<div className="s412-ai-submit">{submitActions}</div>}
    </div>}
    {!editor&&!suggestion&&<section className="s412-ai-empty" aria-label={t('建议结果','Suggestion result')}>
      <h2 className="s412-ai-column-title">{t('建议','Suggestion')}</h2><p>{t('查看建议后，结果会显示在这里。','Your suggestion will appear here.')}</p>
    </section>}
    {suggestion&&<section className="s412-ai-result" aria-label={t('建议结果','Suggestion result')}>
      <div className="s412-ai-output">
      <h2 className="s412-ai-column-title" tabIndex={editor?-1:undefined}>{t('建议','Suggestion')} · {languageLabel[target]}</h2>
      {editor?<div className="s412-ai-comparison">
        <div className="s412-ai-original">
          {mode==='translate'&&<><strong>{isExample?t('示例原文','Example source'):t('翻译原文','Translation source')} · {languageLabel[source]}</strong>
            <p>{sourceText||t('（空白）','(Empty)')}</p></>}
          <strong>{t('采用前的目标内容','Target before applying')} · {languageLabel[target]}</strong>
          <p>{editor.before[target]||t('（空白）','(Empty)')}</p>
        </div>
        <label>{t('建议文本','Suggested text')}<textarea readOnly rows={4} value={suggestion.suggestion}/></label>
      </div>:<textarea aria-label={t('建议文本','Suggested text')} readOnly rows={4} value={suggestion.suggestion}/>}
      {editor&&isExample&&<p className="s412-ai-note">{t('示例建议来自固定案例。','This suggestion comes from a fixed example.')}</p>}
      </div>
      {!editor&&<div className="s412-ai-result-actions">{resultActions}</div>}
      {editor?resultGuidance:<div className="s412-ai-guidance">{resultGuidance}</div>}
      {conflict&&<p role="alert">{t('字段、记录或保存版本已变化。本建议未采用，请重新打开检查。','The field, record or saved revision changed. Reopen the task to review it.')}</p>}
      {adopted&&<p role="status">{t('已填写到草稿，尚未保存。','Applied to the unsaved draft. Use Save to keep it.')}</p>}
    </section>}
    </div>
    </div>
    {editor&&<footer>{editorResult?resultActions:submitActions}</footer>}
  </div>;
}
