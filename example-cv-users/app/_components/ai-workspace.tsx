'use client';

import {useEffect,useRef,useState} from 'react';
import {watchAccountSession} from '../../lib/account/session-change';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto';
import {aiFailures,aiModes,aiPath,aiSections,bytes,factKeys,maxInputBytes,parseAiCommand,parseSuggestion,
  selectedAiInput,type AiFailure,type AiLanguage,type AiMode,type AiSection,type AiSuggestion,type AiTarget} from '../../lib/ai/contract';
import {emptyFacts,exampleInput,mockSuggestion} from '../../lib/ai/mock';
import {readAiRequest,rememberAiRequest,type PendingAiRequest} from '../../lib/ai/pending';
import type {AiDraftSnapshot} from '../../lib/ai/draft';
import {useAiMode,useWorkspaceScope} from './workspace-draft';
import {useUiLocale} from './ui-locale';
import './ai-workspace.css';

const modeLabel={refine:['内容优化','Refine'],generate:['内容生成','Generate'],translate:['双向翻译','Translate']} as const;
const sections={introduction:['个人介绍','Introduction'],experience:['工作经历','Experience'],projects:['项目经历','Projects']} as const;
const factLabels={organization:['公司或项目名称','Company or project name'],role:['实际角色','Actual role'],
  activities:['实际工作内容','Work performed'],tools:['已使用工具','Tools used'],outcomes:['已确认成果','Confirmed outcomes']} as const;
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
    <h1 id="ai-title">{locale==='zh'?'AI 助手':'AI assistant'}</h1>
    <AiTask initialMode="refine" initialSection="introduction" initialSource={locale} binding={null}/>
  </section>;
}

export function AiTask({initialMode,initialSection,initialSource,binding,editor}:{
  initialMode:AiMode;initialSection:AiSection;initialSource:AiLanguage;binding:AiTarget|null;
  editor?:{before:AiDraftSnapshot;apply:(target:AiLanguage,suggestion:string)=>boolean};
}){
  const {locale}=useUiLocale(),zh=locale==='zh',t=(cn:string,en:string)=>zh?cn:en;
  const label=(pair:readonly [string,string])=>pair[zh?0:1];
  const ai=useAiMode(),scope=useWorkspaceScope(),isExample=ai==='example';
  const [mode,setMode]=useState(initialMode),[section,setSection]=useState(initialSection),[source,setSource]=useState(initialSource);
  const [text,setText]=useState(''),[facts,setFacts]=useState(emptyFacts);
  const [confirmed,setConfirmed]=useState(false),[checking,setChecking]=useState(false);
  const [pending,setPending]=useState<PendingAiRequest>();
  const requestInProgress=useRef(false);
  const [problem,setProblem]=useState<AiFailure>();
  const [suggestion,setSuggestion]=useState<AiSuggestion>();
  const [copied,setCopied]=useState(false),[adopted,setAdopted]=useState(false),[conflict,setConflict]=useState(false);
  const [scenario,setScenario]=useState<'ready'|'quota'|'unavailable'>('ready');
  const live=useRef<AbortController|null>(null);
  const target=mode==='translate'?(source==='zh'?'en':'zh'):source;
  const example=exampleInput(mode,section,source);
  const sourceText=isExample&&example.mode!=='generate'?example.text:editor?.before[source]??text;
  const presentedFacts=isExample&&example.mode==='generate'?example.facts:facts;
  const input=mode==='generate'?{mode,section,source,target,facts:presentedFacts}:{mode,section,source,target,text:sourceText};
  const locked=checking||!!pending;
  const size=bytes(mode==='generate'?JSON.stringify(presentedFacts):sourceText);

  useEffect(()=>{
    const controller=new AbortController();
    live.current=controller;
    function invalidate(){
      controller.abort();
      if(scope)rememberAiRequest(scope);
      setPending(undefined);setConfirmed(false);setText('');setFacts(emptyFacts());
      setProblem('workspace-changed');setSuggestion(undefined);setChecking(false);setCopied(false);setAdopted(false);
    }
    const stop=watchAccountSession(invalidate,true);
    const hide=()=>controller.abort();
    function restore(event:PageTransitionEvent){if(event.persisted)window.location.reload();}
    window.addEventListener('pagehide',hide);
    window.addEventListener('pageshow',restore);
    if(scope&&ai==='mock')queueMicrotask(()=>{if(!controller.signal.aborted)setPending(readAiRequest(scope));});
    return ()=>{controller.abort();stop();window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',restore);};
  },[scope,ai]);

  function clearResult(){setSuggestion(undefined);setConfirmed(false);setProblem(undefined);setCopied(false);setAdopted(false);setConflict(false);}
  function clearPending(item:PendingAiRequest){
    if(scope&&readAiRequest(scope)?.requestId===item.requestId)rememberAiRequest(scope);
    setPending(undefined);
  }
  function request(signal:AbortSignal,body:unknown,path=aiPath){
    return fetch(path,{method:'POST',signal,credentials:'same-origin',redirect:'error',cache:'no-store',
      headers:{'Content-Type':'application/json',[workspaceScopeHeader]:scope??''},body:JSON.stringify(body)});
  }
  async function submit(){
    const signal=live.current?.signal;
    if(!signal||signal.aborted||locked||requestInProgress.current||!scope||ai==='closed'||!isExample&&!confirmed)return;
    clearResult();
    if(isExample){
      if(scenario!=='ready'){setProblem(scenario);return;}
      setSuggestion(mockSuggestion(example));return;
    }
    const command=parseAiCommand({requestId:crypto.randomUUID(),binding,...input});
    if(!command){setProblem('invalid');return;}
    requestInProgress.current=true;setChecking(true);
    let item:PendingAiRequest|undefined;
    try{
      const {aiFingerprint}=await import('../../lib/ai/fingerprint');
      item={requestId:command.requestId,fingerprint:await aiFingerprint(command)};
      signal.throwIfAborted();
      rememberAiRequest(scope,item);setPending(item);
      const reply=await request(signal,command);
      const body=await reply.json() as {state?:unknown;requestId?:unknown;synthetic?:unknown;data?:unknown}|null;
      signal.throwIfAborted();
      if(reply.headers.get(workspaceScopeHeader)!==scope){
        if([400,401,403,404,409].includes(reply.status)){clearPending(item);setProblem('denied');}
        else setProblem('unknown');
        return;
      }
      if(!reply.ok){
        const failure=aiFailures.find(value=>value===body?.state)??'unknown';
        if(!['unknown','timeout','unavailable','pending'].includes(failure))clearPending(item);
        setProblem(failure);
        return;
      }
      const data=body?.state==='ready'&&body.requestId===item.requestId&&body.synthetic===true?parseSuggestion(body.data,selectedAiInput(command)):undefined;
      if(!data){setProblem('output-invalid');return;}
      // A login/logout in another tab can race the result. Recheck the active
      // session scope immediately before exposing the suggestion.
      const check=await fetch('/dashboard/ai',{method:'HEAD',signal,cache:'no-store',redirect:'manual'});
      signal.throwIfAborted();
      if(!check.ok||check.headers.get(workspaceScopeHeader)!==scope){
        setProblem('workspace-changed');return;
      }
      clearPending(item);
      setSuggestion(data);
    }catch{if(!signal.aborted)setProblem(item?'unknown':'unavailable');}
    finally{requestInProgress.current=false;if(!signal.aborted)setChecking(false);}
  }
  async function reconcile(){
    const signal=live.current?.signal;
    if(!signal||signal.aborted||!pending||checking||requestInProgress.current)return;
    requestInProgress.current=true;setChecking(true);
    try{
      const reply=await request(signal,pending,aiPath+'/receipt');
      const body=await reply.json() as {state?:unknown;requestId?:unknown;synthetic?:unknown;data?:unknown}|null;
      signal.throwIfAborted();
      if(reply.headers.get(workspaceScopeHeader)!==scope||!reply.ok||body?.requestId!==pending.requestId){
        setProblem(reply.status===401||reply.status===403?'denied':'unknown');return;
      }
      if(body.state==='complete'||body.state==='failed'){
        clearPending(pending);setProblem('result-unavailable');
      }else setProblem(body.state==='pending'?'pending':'unknown');
    }catch{if(!signal.aborted)setProblem('unknown');}
    finally{requestInProgress.current=false;if(!signal.aborted)setChecking(false);}
  }
  function apply(value:string){
    if(live.current?.signal.aborted)return;
    if(editor&&!editor.apply(target,value)){setConflict(true);return;}
    setAdopted(true);
  }
  async function copy(value:string){
    const signal=live.current?.signal;
    if(!signal||signal.aborted)return;
    try{await navigator.clipboard.writeText(value);if(!signal.aborted)setCopied(true);}
    catch{if(!signal.aborted)setCopied(false);}
  }

  if(!scope||ai==='closed')return <p role="status">{t(...symbol.closed)}</p>;
  if(problem==='workspace-changed')return <p role="status">{t(...symbol['workspace-changed'])}</p>;
  return <div className="s412-ai-task">
    <div className="s412-ai-source">
      <strong>{isExample?t('示例模式','Sample mode'):t('合成验收模式','Synthetic test mode')}</strong>
      <p>{isExample?t('以下结果来自固定合成示例。私人草稿不会发送给 AI。','Results use fixed synthetic examples. Private drafts are never sent to AI.'):
        t('仅处理下方所示输入；当前使用 Mock，尚无真实模型调用。','Only the input shown below is processed. This mode uses a mock provider.')}</p>
    </div>
    {!editor&&<div className="s412-ai-choices" role="group" aria-label={t('AI 功能','AI task')}>
      {aiModes.map(value=><button key={value} type="button" className="media-button" aria-pressed={mode===value} disabled={locked}
        onClick={()=>{setMode(value);clearResult();}}>{label(modeLabel[value])}</button>)}
    </div>}
    <div className="s412-ai-controls">
      {!editor&&<label>{t('栏目','Section')}<select value={section} disabled={locked} onChange={event=>{setSection(event.target.value as AiSection);clearResult();}}>
        {aiSections.map(value=><option key={value} value={value}>{label(sections[value])}</option>)}
      </select></label>}
      {(!editor||mode!=='translate')&&<label>{mode==='translate'?t('源语言','Source language'):t('建议语言','Suggestion language')}
        <select value={source} disabled={locked} data-dialog-focus={editor&&mode!=='translate'?'':undefined} onChange={event=>{setSource(event.target.value as AiLanguage);clearResult();}}>
          <option value="zh">中文</option><option value="en">English</option>
        </select>
      </label>}
      {mode==='translate'&&<p>{languageLabel[source]} → {languageLabel[target]}</p>}
      {isExample&&!editor&&<label>{t('体验状态','Example outcome')}<select value={scenario} disabled={locked}
        onChange={event=>{setScenario(event.target.value as typeof scenario);clearResult();}}>
        <option value="ready">{t('正常','Success')}</option>
        <option value="quota">{t('额度用尽','Quota reached')}</option>
        <option value="unavailable">{t('服务不可用','Unavailable')}</option>
      </select></label>}
    </div>
    {mode==='generate'?<div className="s412-ai-facts">
      {factKeys.map(key=><label key={key}>{label(factLabels[key])}<textarea rows={2} value={presentedFacts[key]} readOnly={isExample} disabled={locked} maxLength={1800}
        onChange={event=>{setFacts(previous=>({...previous,[key]:event.target.value}));clearResult();}}/></label>)}
    </div>:<label>{isExample?t('示例原文','Example source'):t('本次准备发送的原文','Source text to submit')}
      <textarea value={sourceText} rows={4} maxLength={4000} readOnly={isExample||!!editor} disabled={locked}
        onChange={event=>{setText(event.target.value);clearResult();}}/>
    </label>}
    {editor&&!suggestion&&<div className="s412-ai-original"><strong>{t('当前目标字段','Current target field')} · {languageLabel[target]}</strong>
      <p>{editor.before[target]||t('（空白）','(Empty)')}</p></div>}
    {!isExample&&<><p className="s412-ai-note">{size} / {maxInputBytes} {t('字节','bytes')}</p>
      <label className="s412-ai-check"><input type="checkbox" checked={confirmed} disabled={locked}
        onChange={event=>setConfirmed(event.target.checked)}/>{t('确认只提交上方选定内容和已核实的事实。','Submit only the selected content and confirmed facts above.')}</label></>}
    <div className="s412-ai-actions">
      {pending?<button type="button" className="media-button" disabled={checking} onClick={()=>void reconcile()}>{t('核对原请求','Check original request')}</button>:
        <button type="button" className="media-button media-button-primary" disabled={checking||!isExample&&(!confirmed||size>maxInputBytes)}
          data-dialog-focus={editor&&mode==='translate'?'':undefined} onClick={()=>void submit()}>{t('查看建议','Review suggestion')}</button>}
      {checking&&<span role="status">{t('正在等待结果…','Waiting for the result…')}</span>}
    </div>
    {pending&&!checking&&<p className="s412-ai-note">{t('关闭页面不会确认上游已停止，也不会自动重发。','Closing the page does not confirm that processing stopped. Requests are never automatically resent.')}</p>}
    {problem&&<p role="alert" className="s412-ai-error">{label(symbol[problem])}</p>}
    {suggestion&&<section className="s412-ai-result" aria-label={t('建议结果','Suggestion result')}>
      <h2>{t('建议','Suggestion')} · {languageLabel[target]}</h2>
      <div className="s412-ai-comparison">
        <section className="s412-ai-original">
          <strong>{editor?t('采用前的目标内容','Target before applying'):t('原始输入','Original input')}</strong>
          <p>{(editor?editor.before[target]:mode==='generate'?factKeys.map(key=>presentedFacts[key]).filter(Boolean).join('\n'):sourceText)||t('（空白）','(Empty)')}</p>
        </section>
        <label>{t('建议文本','Suggested text')}<textarea readOnly rows={4} value={suggestion.suggestion}/></label>
      </div>
      <p className="s412-ai-note">{t('请核对事实、术语和个人与团队成果。','Verify the facts, terminology and attribution before using this text.')}</p>
      {!!suggestion.change_notes.length&&<><h3>{t('修改说明','Change notes')}</h3><ul>{suggestion.change_notes.map((value,i)=><li key={i}>{value}</li>)}</ul></>}
      {!!suggestion.facts_to_confirm.length&&<><h3>{t('待补充或确认','Facts to confirm')}</h3><ul>{suggestion.facts_to_confirm.map((value,i)=><li key={i}>{value}</li>)}</ul></>}
      {!!suggestion.suggestion&&<div className="s412-ai-actions">
        <button type="button" className="media-button" onClick={()=>void copy(suggestion.suggestion)}>{t('复制建议','Copy suggestion')}</button>
        <button type="button" className="media-button media-button-primary" disabled={adopted||conflict} onClick={()=>apply(suggestion.suggestion)}>
          {editor?t('采用到未保存草稿','Apply to unsaved draft'):t('采用到临时文本','Use in scratch text')}
        </button>
        <button type="button" className="media-button" onClick={clearResult}>{t('取消建议','Discard suggestion')}</button>
        {copied&&<span role="status">{t('已复制','Copied')}</span>}
      </div>}
      {conflict&&<p role="alert">{t('字段、记录或保存版本已变化。本建议未采用，请重新打开检查。','The field, record or saved revision changed. Reopen the task to review it.')}</p>}
      {adopted&&<p role="status">{editor?t('已采用到未保存草稿。请使用原有保存按钮。','Applied to the unsaved draft. Use the existing save action to persist it.'):
        t('已采用到临时文本。未更改任何编辑器字段。','Applied to scratch text. No editor field was changed.')}</p>}
      {adopted&&!editor&&<textarea readOnly rows={3} aria-label={t('临时文本','Scratch text')} value={suggestion.suggestion}/>}
    </section>}
  </div>;
}
