'use client';

import {useCallback,useLayoutEffect,useRef,useState,type KeyboardEvent} from 'react';
import {watchAccountSession} from '../../../../lib/account/session-change';
import {createInlineRequests} from '../../../../lib/ai/inline-requests';
import {needsTranslationReview,translationSuggestionLabel} from '../../../../lib/ai/review-gate';
import {digestText,eligibleText,translationPair} from '../../../../lib/company/translation-fields';
import type {CompanyDoc,Lang} from '../../../../lib/company/model';
import {explicitSource} from '../../../../lib/company/translation-scope';
import {TranslationBatch} from './translation-batch';
import {FileDialog} from '../../../_components/local-file-dialog';
import {useText} from '../../talent/shared';

type Api=(cmd:Record<string,unknown>,signal:AbortSignal)=>Promise<unknown>;
function response(value:unknown):Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('INVALID');
  return value as Record<string,unknown>;
}
type Request={regenerate?:string;translationMode:Mode;epoch:number;field:string;item:string|null;expected:number;source:Lang;target:Lang;text:string;
  request:string;targetDigest:string;sourceDigest:string};
type Suggestion={cmd:Request;text:string;notes?:string[]};
type Mode='provider'|'synthetic';
type Input=HTMLInputElement|HTMLTextAreaElement;

export function useCompanyTranslation(gate:{mode:Mode;epoch:number;sampleOnly?:boolean}|undefined,context:string,locale:Lang,api:Api,
  saved:CompanyDoc|undefined,version:number,draft:CompanyDoc,change:(next:CompanyDoc)=>void,panel:string){
  const t=useText(),mode=gate?.mode,epoch=gate?.epoch,sample=gate?.sampleOnly===true;
  const sampleText='虚构花园有 2 条步道。';
  const permitted=(field:string,item:string|null,source:Lang,text:string)=>!sample||
   (field==='introduction'&&item===null&&source==='zh'&&text===sampleText);
  const [requests]=useState(createInlineRequests);
  const [enabled,toggle]=useState(false),[notice,report]=useState('');
  const [batch,expand]=useState(false),[pending,setPending]=useState(false);
  const [undo,rememberUndo]=useState<{before:CompanyDoc;after:CompanyDoc}>();
  const [offer,show]=useState<Suggestion>(),[review,open]=useState(false);
  const job=useRef<{timer?:ReturnType<typeof setTimeout>;check?:AbortController;sequence:number;pending?:number;attempted?:Set<string>;ime?:EventTarget}>({sequence:0});
  const latest=useRef({draft,change});
  useLayoutEffect(()=>{latest.current={draft,change};});
  const clear=useCallback(()=>{
    clearTimeout(job.current.timer);
    job.current.sequence++;job.current.pending=undefined;setPending(false);
    job.current.check?.abort();
    requests.clear();
    expand(false);show(undefined);open(false);report('');
  },[requests]);
  useLayoutEffect(()=>{
    const current=job.current;
    const off=watchAccountSession(()=>{job.current.attempted?.clear();clear();toggle(false);},true);
    return ()=>{
      off();current.sequence++;current.pending=undefined;clearTimeout(current.timer);
      current.check?.abort();current.ime=undefined;requests.clear();
    };
  },[clear,requests,mode,epoch,context,version,enabled,sample]);
  const snapshot=JSON.stringify([mode,epoch,context,version,enabled,sample]);
  const [previous,setPrevious]=useState(snapshot);
  const [lease,remember]=useState({mode,epoch});
  if(lease.mode!==mode||lease.epoch!==epoch){job.current.attempted?.clear();remember({mode,epoch});toggle(false);}
  if(previous!==snapshot){
    setPrevious(snapshot);rememberUndo(undefined);setPending(false);
    expand(false);show(undefined);open(false);report('');

  }

  const failure=(err:unknown)=>{
    const code=err instanceof Error?err.message:'';
    return code==='CLOSED'?t('翻译不可用，请核对编辑权限。','Translation unavailable. Check editing access.'):
      code==='STALE'?t('版本或请求已变化，请核对草稿。','Check the current draft and request.'):
      code==='CAP'?t('企业翻译额度已用完。','Company translation quota reached.'):
      t('翻译未确认，输入已保留，不会自动重试。','Translation unconfirmed. Input retained. No automatic retry.');
  };
  const attemptKey=(field:string,item:string|null,source:Lang,text:string,regenerate?:string)=>{
    // A bounded, ephemeral UI dedup hint only, not a security digest or a
    // substitute for the server's SHA-256 request fingerprint. Collisions
    // fail closed (deny a click); do not retain historical source text.
    let a=2166136261,b=0x9e3779b9;
    for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);a=Math.imul(a^c,16777619);b=Math.imul(b^c,2246822519);}
    return JSON.stringify([mode,epoch,version,field,item,source,text.length,a,b,regenerate??null]);
  };
  const atLimit=()=> (job.current.attempted?.size??0)>=1024;
  function edited(field:string,item:string|null,source:Lang,text:string,regenerate?:string,explicit=false){
    const userRequest=mode==='provider'&&(explicit||!!regenerate);
    const key=attemptKey(field,item,source,text,regenerate);
    // Click handlers can run before React commits a disabled state. Never
    // let a second request clear/abort a first reservation in this window.
    if(userRequest&&(job.current.pending!==undefined||job.current.attempted?.has(key)||atLimit()||
      job.current.check&&!job.current.check.signal.aborted))return;
    clear();
    if(!permitted(field,item,source,text)||sample&&regenerate||mode==='provider'&&!explicit&&!regenerate)return;
    if(!enabled||!mode||!epoch||!saved||job.current.ime||!text.trim())return;
    const target=source==='zh'?'en':'zh';
    const pair=translationPair(saved,item,field);
    if(!pair||pair[target]!==''||translationPair(draft,item,field)?.[target]!=='')return;
    if(!eligibleText(text,field)){
      report(t('请缩短文字并移除链接或私人联系信息。','Shorten the text and remove links or private contact details.'));
      return;
    }
    const sequence=job.current.sequence;
    if(userRequest){job.current.pending=sequence;setPending(true);}
    const valid=()=>{
      const active=translationPair(latest.current.draft,item,field);
      return sequence===job.current.sequence&&active?.[source]===text&&active[target]==='';
    };
    job.current.timer=setTimeout(async()=>{
      try{
      if(!valid())return;
      report(t('正在翻译…','Translating…'));
      let cmd:Request|undefined,issue='';
      const answer=await requests.run(undefined,valid,async signal=>{
        cmd={...(regenerate?{regenerate}:{}),translationMode:mode,epoch,item,field,request:crypto.randomUUID(),source,target,text,expected:version,
          sourceDigest:await digestText(pair[source]),targetDigest:await digestText(pair[target])};
        if(signal.aborted||!valid())return {text:''};
        try{
          if(userRequest){
            // Once actually submitted, outcome may be unknown. Don't
            // offer the identical request again within this editor.
            (job.current.attempted??=new Set()).add(key);
          }
          const r=response(await api({...cmd,action:'suggestTranslation'},signal));
          if(r.request!==cmd.request||r.mode!==mode||typeof r.text!=='string'||!eligibleText(r.text,field)||
            !Array.isArray(r.notes)||!r.notes.every(n=>typeof n==='string'))return {state:'invalid'};
          return {text:r.text,notes:r.notes};
        }catch(error){issue=failure(error);return {state:'unavailable'};}
      });
      if(!valid())return;
      if(!cmd||!('text' in answer)||!answer.text){report(issue||failure(null));return;}
      report('');show({cmd,...answer});
      }finally{
        if(job.current.pending===sequence){job.current.pending=undefined;setPending(false);}
      }
    },mode==='provider'?0:1000);
  }

  async function apply(candidate:Suggestion){
    if(job.current.check&&!job.current.check.signal.aborted)return;
    const {cmd,text}=candidate;
    const {field,item,source,target}=cmd;
    const check=new AbortController();
    job.current.check=check;
    open(false);show(undefined);
    try{
      const suggestionDigest=await digestText(text);
      if(check.signal.aborted)return;
      const result=response(await api({...cmd,action:'checkTranslation',suggestionDigest},check.signal));
      if(check.signal.aborted)return;
      const {draft:doc,change:commit}=latest.current;
      const pair=translationPair(doc,item,field);
      if(result.verified!==cmd.request||pair?.[source]!==cmd.text||pair[target]!=='')throw Error('STALE');
      const next=item?{...doc,items:doc.items.map(row=>row.id!==item?row:
        {...row,[target]:{...row[target],[field]:text}})}:{...doc,[target]:{...doc[target],[field]:text}};
      commit(next);rememberUndo({before:doc,after:next});
    }catch(error){if(!check.signal.aborted)report(failure(error));}
    finally{if(job.current.check===check)job.current.check=undefined;}
  }

  function bind(field:string,item:string|null,lang:Lang){
    const candidate=enabled&&mode&&offer?.cmd.field===field&&offer.cmd.item===item&&offer.cmd.target===lang?offer:undefined;
    const proposed=enabled&&mode==='provider'&&saved&&!offer&&!batch?
      explicitSource(draft,saved,field,item,lang):undefined;
    const source=proposed&&permitted(field,item,lang,proposed)?proposed:undefined;
    const prior=!!source&&job.current.attempted?.has(attemptKey(field,item,lang,source));
    const blocked=pending||!!prior||atLimit();
    const confirm=!!candidate&&needsTranslationReview('',candidate.text,candidate.notes);
    function accept(){
      if(!candidate||job.current.ime)return;
      if(confirm)open(true);else void apply(candidate);
    }
    return {
      input:{
        onCompositionStart:(event:React.CompositionEvent<Input>)=>{job.current.ime=event.currentTarget;clear();},
        onCompositionEnd:(event:React.CompositionEvent<Input>)=>{
          if(job.current.ime!==event.currentTarget)return;
          job.current.ime=undefined;
          edited(field,item,lang,event.currentTarget.value);
        },
        onKeyDown:(e:KeyboardEvent<Input>)=>{
          if(!candidate||job.current.ime||e.nativeEvent.isComposing||e.keyCode===229||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
          if(e.key==='Escape'){e.preventDefault();clear();}
          if(e.key==='Tab'){e.preventDefault();accept();}
        },
      },
      suggestion:candidate?.text,
      chip:source?<button type="button" className="dashboard-action dashboard-action-text" disabled={blocked}
        onClick={()=>{if(!job.current.ime)edited(field,item,lang,source,undefined,true);}}>
        {pending?t('正在翻译…','Translating…'):prior||atLimit()?t('已请求，勿重复提交','Already requested; no resend'):lang==='zh'?t('译为英文 · 1 次','Translate to English · 1 request'):t('译为中文 · 1 次','Translate to Chinese · 1 request')}
      </button>:candidate&&<button type="button" className="dashboard-action dashboard-action-text"
        aria-label={translationSuggestionLabel(mode==='synthetic'?'mock':'owner',locale,confirm)}
        onClick={accept}>{t('译文建议 · Tab 采纳','Translation · Tab to accept')}</button>,
    };
  }
  const title=t('智能翻译','Smart translation');
  return {clear,edited,bind,
    control:mode&&<div className="ecv-tools"><span>{title}{mode==='synthetic'?t('（模拟）',' (simulation)'):''}</span>
      <button type="button" className="translation-switch" role="switch" aria-checked={enabled} aria-label={title}
        onClick={()=>{
          if(!enabled&&!window.confirm(sample?t('仅点击一次翻译后才向 OpenAI 发送指定虚构例句，计入企业用量，不会自动发布。','Only the approved fictional sentence is sent to OpenAI on request. Counts as one company translation. Never auto-publishes.'):mode==='synthetic'?t('仅用合成资料，模拟翻译当前编辑的字段。','Use synthetic company text only. Simulate translation of edited fields.'):
            t('仅点击翻译或确认批量翻译时才发送所选原文给 OpenAI，计入企业独立额度。请勿输入私人信息。采纳后仍需手动保存。','Only fields you explicitly request will be sent to OpenAI and count toward company usage. Exclude private data. Save manually after accepting.')))return;
          clear();toggle(!enabled);
        }}><span aria-hidden="true"/></button></div>,
    message:<>
      {enabled&&mode&&saved&&epoch&&<div className="ecv-tools">
        {sample?<p>{t('仅限一次虚构测试：在空白中文企业简介中输入「虚构花园有 2 条步道。」英文栏须保持为空。请勿覆盖已有内容。','One sample only: use an empty company introduction. Enter “虚构花园有 2 条步道。” in Chinese and leave English empty. Do not overwrite existing text.')}</p>:<button type="button" disabled={pending} onClick={()=>{if(!job.current.ime&&job.current.pending===undefined){clear();expand(true);}}}>{t('批量翻译','Batch translation')}</button>}
        {offer&&<>
          <button type="button" onClick={clear}>{t('忽略建议','Dismiss suggestion')}</button>
          {!sample&&!offer.cmd.regenerate&&<button type="button" disabled={pending} onClick={()=>{
            if(job.current.pending!==undefined)return;
            if(window.confirm(t('将占用一次新的企业翻译额度，继续吗？','Use one more company translation request?'))){
              const {field,item,source,text,request}=offer.cmd;
              edited(field,item,source,text,request);
            }
          }}>{t('重新翻译','Translate again')}</button>}
        </>}
        {undo&&draft===undo.after&&<button type="button" onClick={()=>{change(undo.before);rememberUndo(undefined);}}>
          {t('撤销采纳','Undo translation')}</button>}
        {!sample&&batch&&<TranslationBatch panel={panel} mode={mode} saved={saved} draft={draft} version={version} epoch={epoch}
          source={locale} api={api} cancel={()=>expand(false)} commit={next=>{
            if(latest.current.draft!==draft)throw Error('STALE');
            change(next);rememberUndo({before:draft,after:next});
          }}/>}
      </div>}
      {notice&&<p role="status">{notice}</p>}
      {review&&offer&&<FileDialog title={t('翻译建议','Suggested translation')} close={()=>open(false)} className="s412-ai-dialog">
        <p lang={offer.cmd.target}>{offer.text}</p>
        {!!offer.notes?.length&&<p>{t('待核实','To verify')} · {offer.notes.join(' / ')}</p>}
        <button type="button" data-dialog-focus onClick={()=>open(false)}>{t('取消','Cancel')}</button>
        <button type="button" onClick={()=>void apply(offer)}>{t('采用翻译','Apply translation')}</button>
      </FileDialog>}</>,
  };
}
