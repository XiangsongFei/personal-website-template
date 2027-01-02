'use client';

import {useLayoutEffect,useRef,useState} from 'react';
import {watchAccountSession} from '../../../../lib/account/session-change';
import {copySamples} from '../../../../lib/company/refinement-samples';
import {digestText} from '../../../../lib/company/translation-fields';
import {useText} from '../../talent/shared';
import type {Lang} from '../../../../lib/company/model';

type Props={lang:Lang;used:number;epoch:number;version:number;source:string;api:(cmd:Record<string,unknown>,signal:AbortSignal)=>Promise<unknown>;apply:(text:string)=>void};
type Offer={request:string;text:string;sourceDigest:string;inputTokens:number;outputTokens:number;estimatedNanoUSD:number};
export function CompanyRefinement(p:Props){
 const t=useText(),[offer,setOffer]=useState<Offer>(),[busy,setBusy]=useState(false),[message,tell]=useState('');
 const active=useRef<AbortController|undefined>(undefined),[attempted,mark]=useState(p.used>0),[closed,close]=useState(false);
 useLayoutEffect(()=>{
  const off=watchAccountSession(()=>{active.current?.abort();setOffer(undefined);close(true);},true);
  return ()=>{off();active.current?.abort();};
 },[]);
 const eligible=p.source===copySamples[p.lang];
 async function run(adopt:boolean){
  if(active.current||closed||!eligible||adopt&&!offer||!adopt&&attempted)return;
  if(!adopt&&!window.confirm(t('仅发送已保存的虚构示例，使用一次独立企业文案优化额度；采纳后仍需另行保存。','Send only the saved fictional sample; use one separate company refinement request. Save manually after accepting.')))return;
  const ctrl=new AbortController();active.current=ctrl;setBusy(true);tell('');
  if(!adopt)mark(true);
  try{
   const request=offer?.request??crypto.randomUUID(),sourceDigest=await digestText(p.source);
   const cmd={request,epoch:p.epoch,expected:p.version,lang:p.lang,sourceDigest,confirm:true};
   if(ctrl.signal.aborted)return;
   if(adopt&&offer){
    const suggestionDigest=await digestText(offer.text);
    if(ctrl.signal.aborted)return;
    const r=await p.api({...cmd,action:'checkRefinement',suggestionDigest},ctrl.signal) as {verified?:string};
    if(ctrl.signal.aborted||r?.verified!==request)throw Error('STALE');
    p.apply(offer.text);setOffer(undefined);
   }else{
    const r=await p.api({...cmd,action:'suggestRefinement'},ctrl.signal) as Offer&{mode?:string};
    if(ctrl.signal.aborted)return;
    if(r?.mode!=='provider'||r.request!==request||typeof r.text!=='string'||!r.text||
       ![r.inputTokens,r.outputTokens,r.estimatedNanoUSD].every(x=>Number.isSafeInteger(x)&&x>0))throw Error('INVALID');
    setOffer({...r,sourceDigest});
   }
  }catch{if(!ctrl.signal.aborted){setOffer(undefined);tell(t('请求未确认或授权变化。原文保留，不自动重试。','Request unconfirmed or permission changed. Original retained. No automatic retry.'));}}
  finally{if(active.current===ctrl){active.current=undefined;if(!ctrl.signal.aborted)setBusy(false);}}
 }
 return <section>
   <p>{t('独立真实文案优化试点 · 仅限虚构简介，未自动保存或发布。','Separate live refinement pilot · fictional introduction only; no automatic save or publication.')}</p>
   {p.used>0&&<p>{t('该独立试点次数已占用；不自动重发。','This independent pilot slot has been used; no automatic resend.')}</p>}
   {!eligible?<p>{t('需先保存指定虚构简介，禁止发送其他原文。','Save the approved fictional introduction first. Other source text is blocked.')}</p>:<button type="button" disabled={busy||attempted||closed} onClick={()=>void run(false)}>{t('同语种优化 · 1 次','Refine in same language · 1 request')}</button>}
   {offer&&<>
     <p>{t('原文','Source')} · {p.source}</p>
     <p>{t('真实建议','Live suggestion')} · {offer.text}</p>
     <p>{t('用量及估算，非账单','Usage and estimate, not a bill')} · {offer.inputTokens} / {offer.outputTokens} · {offer.estimatedNanoUSD} nanoUSD</p>
     <button type="button" disabled={busy||closed} onClick={()=>void run(true)}>{t('已核对，填入草稿','Reviewed, insert into draft')}</button>
     <button type="button" disabled={busy} onClick={()=>setOffer(undefined)}>{t('取消','Dismiss')}</button>
   </>}
   <p role="status">{message}</p>
 </section>;
}
