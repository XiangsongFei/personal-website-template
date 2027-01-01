'use client';

import {useCallback,useLayoutEffect,useRef,useState,type KeyboardEvent} from 'react';
import {watchAccountSession} from '../../../../lib/account/session-change';
import {createInlineRequests} from '../../../../lib/ai/inline-requests';
import {needsTranslationReview,translationSuggestionLabel} from '../../../../lib/ai/review-gate';
import {digestText,eligibleText,translationPair} from '../../../../lib/company/translation-fields';
import type {CompanyDoc,Lang} from '../../../../lib/company/model';
import {FileDialog} from '../../../_components/local-file-dialog';
import {useText} from '../../talent/shared';

type Api=(cmd:Record<string,unknown>,signal:AbortSignal)=>Promise<unknown>;
function response(value:unknown):Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('INVALID');
  return value as Record<string,unknown>;
}
type Request={translationMode:Mode;epoch:number;field:string;item:string|null;expected:number;source:Lang;target:Lang;text:string;
  request:string;targetDigest:string;sourceDigest:string};
type Suggestion={cmd:Request;text:string;notes?:string[]};
type Mode='provider'|'synthetic';
type Input=HTMLInputElement|HTMLTextAreaElement;

export function useCompanyTranslation(gate:{mode:Mode;epoch:number}|undefined,context:string,locale:Lang,api:Api,
  saved:CompanyDoc|undefined,version:number,draft:CompanyDoc,change:(next:CompanyDoc)=>void){
  const t=useText(),mode=gate?.mode,epoch=gate?.epoch;
  const [requests]=useState(createInlineRequests);
  const [enabled,toggle]=useState(false),[notice,report]=useState('');
  const [offer,show]=useState<Suggestion>(),[review,open]=useState(false);
  const job=useRef<{timer?:ReturnType<typeof setTimeout>;check?:AbortController;sequence:number;ime?:EventTarget}>({sequence:0});
  const latest=useRef({draft,change});
  useLayoutEffect(()=>{latest.current={draft,change};});
  const clear=useCallback(()=>{
    clearTimeout(job.current.timer);
    job.current.sequence++;
    job.current.check?.abort();
    requests.clear();
    show(undefined);open(false);report('');
  },[requests]);
  useLayoutEffect(()=>{
    const current=job.current;
    const off=watchAccountSession(()=>{clear();toggle(false);},true);
    return ()=>{
      off();current.sequence++;clearTimeout(current.timer);
      current.check?.abort();current.ime=undefined;requests.clear();
    };
  },[clear,requests,mode,epoch,context,version,enabled]);
  const snapshot=JSON.stringify([mode,epoch,context,version,enabled]);
  const [previous,setPrevious]=useState(snapshot);
  const [lease,remember]=useState({mode,epoch});
  if(lease.mode!==mode||lease.epoch!==epoch){remember({mode,epoch});toggle(false);}
  if(previous!==snapshot){
    setPrevious(snapshot);
    show(undefined);open(false);report('');

  }

  const failure=(err:unknown)=>{
    const code=err instanceof Error?err.message:'';
    return code==='CLOSED'?t('翻译不可用，请核对编辑权限。','Translation unavailable. Check editing access.'):
      code==='STALE'?t('版本或请求已变化，请核对草稿。','Check the current draft and request.'):
      code==='CAP'?t('企业翻译额度已用完。','Company translation quota reached.'):
      t('翻译未确认，输入已保留，不会自动重试。','Translation unconfirmed. Input retained. No automatic retry.');
  };
  function edited(field:string,item:string|null,source:Lang,text:string){
    clear();
    if(!enabled||!mode||!epoch||!saved||job.current.ime||!text.trim())return;
    const target=source==='zh'?'en':'zh';
    const pair=translationPair(saved,item,field);
    if(!pair||pair[target]!==''||translationPair(draft,item,field)?.[target]!=='')return;
    if(!eligibleText(text,field)){
      report(t('请缩短文字并移除链接或私人联系信息。','Shorten the text and remove links or private contact details.'));
      return;
    }
    const sequence=job.current.sequence;
    const valid=()=>{
      const active=translationPair(latest.current.draft,item,field);
      return sequence===job.current.sequence&&active?.[source]===text&&active[target]==='';
    };
    job.current.timer=setTimeout(async()=>{
      if(!valid())return;
      report(t('正在翻译…','Translating…'));
      let cmd:Request|undefined,issue='';
      const answer=await requests.run(undefined,valid,async signal=>{
        cmd={translationMode:mode,epoch,item,field,request:crypto.randomUUID(),source,target,text,expected:version,
          sourceDigest:await digestText(pair[source]),targetDigest:await digestText(pair[target])};
        if(signal.aborted||!valid())return {text:''};
        try{
          const r=response(await api({...cmd,action:'suggestTranslation'},signal));
          if(r.request!==cmd.request||r.mode!==mode||typeof r.text!=='string'||!eligibleText(r.text,field)||
            !Array.isArray(r.notes)||!r.notes.every(n=>typeof n==='string'))return {state:'invalid'};
          return {text:r.text,notes:r.notes};
        }catch(error){issue=failure(error);return {state:'unavailable'};}
      });
      if(!valid())return;
      if(!cmd||!('text' in answer)||!answer.text){report(issue||failure(null));return;}
      report('');show({cmd,...answer});
    },1000);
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
      if(item)commit({...doc,items:doc.items.map(row=>row.id!==item?row:
        {...row,[target]:{...row[target],[field]:text}})});
      else commit({...doc,[target]:{...doc[target],[field]:text}});
    }catch(error){if(!check.signal.aborted)report(failure(error));}
    finally{if(job.current.check===check)job.current.check=undefined;}
  }

  function bind(field:string,item:string|null,lang:Lang){
    const candidate=enabled&&mode&&offer?.cmd.field===field&&offer.cmd.item===item&&offer.cmd.target===lang?offer:undefined;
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
      chip:candidate&&<button type="button" className="dashboard-action dashboard-action-text"
        aria-label={translationSuggestionLabel(mode==='synthetic'?'mock':'owner',locale,confirm)}
        onClick={accept}>{t('译文建议 · Tab 采纳','Translation · Tab to accept')}</button>,
    };
  }
  const title=t('智能翻译','Smart translation');
  return {clear,edited,bind,
    control:mode&&<div className="ecv-tools"><span>{title}{mode==='synthetic'?t('（模拟）',' (simulation)'):''}</span>
      <button type="button" className="translation-switch" role="switch" aria-checked={enabled} aria-label={title}
        onClick={()=>{
          if(!enabled&&!window.confirm(mode==='synthetic'?t('仅用合成资料，模拟翻译当前编辑的字段。','Use synthetic company text only. Simulate translation of edited fields.'):
            t('当前编辑的双语字段会发送给 OpenAI，计入企业独立额度。请勿输入私人信息。采纳后仍需手动保存。','Edited fields will be sent to OpenAI and count toward company usage. Exclude private data. Save manually after accepting.')))return;
          clear();toggle(!enabled);
        }}><span aria-hidden="true"/></button></div>,
    message:<>{notice&&<p role="status">{notice}</p>}
      {review&&offer&&<FileDialog title={t('翻译建议','Suggested translation')} close={()=>open(false)} className="s412-ai-dialog">
        <p lang={offer.cmd.target}>{offer.text}</p>
        {!!offer.notes?.length&&<p>{t('待核实','To verify')} · {offer.notes.join(' / ')}</p>}
        <button type="button" data-dialog-focus onClick={()=>open(false)}>{t('取消','Cancel')}</button>
        <button type="button" onClick={()=>void apply(offer)}>{t('采用翻译','Apply translation')}</button>
      </FileDialog>}</>,
  };
}
