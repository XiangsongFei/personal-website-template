'use client';
import {useEffect,useRef,useState} from 'react';
import {useText} from '../talent/shared';
import {useUiLocale} from '../../_components/ui-locale';
import {evidenceDigest,guidanceActions,selectedEvidence} from '../../../lib/matching/guidance';
import {labels,terms,type Criteria,type Criterion} from '../../../lib/matching/model';
import {watchAccountSession} from '../../../lib/account/session-change';

type Action=keyof typeof guidanceActions;
export function PersonalGuidance({spec,facts,scope}:{spec:Criteria;facts:Criteria;scope:string}){
 const {locale}=useUiLocale(),t=useText();
 const [keys,set]=useState<Criterion[]>([]);
 const [steps,show]=useState<Action[]>([]);
 const [phase,mark]=useState<'idle'|'waiting'|'problem'|'done'>('idle');
 const active=useRef<AbortController|null>(null);
 const fields=(Object.keys(labels) as Criterion[]).filter(k=>k==='years'?spec.years!==null:spec[k].length);
 const rows=selectedEvidence(spec,facts,keys);
 useEffect(()=>{const off=watchAccountSession(()=>{active.current?.abort();mark('problem');set([]);show([]);},true);
   return ()=>{active.current?.abort();off();};},[]);
 async function explain(){
   if(!rows.length||phase!=='idle'||active.current||!window.confirm(t(
    '仅发送所选条件和已授权的对应依据，使用个人 AI 额度。继续吗？',
    'Use personal AI quota to send only the chosen criteria and matching authorized evidence?')))return;
   mark('waiting');
   const ctrl=new AbortController();active.current=ctrl;
   try{
     const digest=await evidenceDigest(rows),request=crypto.randomUUID();
     if(ctrl.signal.aborted)return;
     const reply=await fetch('/api/recruitment',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
      signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(18000)]),
      headers:{'Content-Type':'application/json','X-Workspace-Draft-Scope':scope},
      body:JSON.stringify({op:'selfGuide',request,confirmed:true,language:locale,spec,fields:keys,digest})});
     if(!reply.ok)throw Error('UNAVAILABLE');
     const data=await reply.json() as {request:string;digest:string;steps:{action:Action;id:number}[]};
     if(data.request!==request||data.digest!==digest||!Array.isArray(data.steps)||data.steps.length!==rows.length||
       !data.steps.every((s,i)=>s.id===rows[i].id&&rows[i].options.includes(s.action)))throw Error('INVALID');
     if(!ctrl.signal.aborted){show(data.steps.map(s=>s.action));mark('done');}
   }catch{if(!ctrl.signal.aborted)mark('problem');}
   finally{if(active.current===ctrl)active.current=null;}
 }
 return <section className="career-guide">
  <h3>{t('AI 求职准备建议','AI preparation tips')}</h3>
  <p>{t('仅供本人参考，不会联系企业或更改简历。','Only for you. No employer contact or résumé changes.')}</p>
  <fieldset disabled={phase!=='idle'}><legend>{t('选择本次使用的依据','Select evidence for this request')}</legend>
    {fields.map(k=><label key={k}><input type="checkbox" checked={keys.includes(k)}
      onChange={e=>set(e.target.checked?[...keys,k]:keys.filter(f=>f!==k))}/>{t(...labels[k])}</label>)}
    <button type="button" disabled={!rows.length} onClick={()=>void explain()}>{t('获取准备建议','Get preparation tips')}</button>
  </fieldset>
  {phase==='waiting'&&<p role="status">{t('正在生成…','Generating…')}</p>}
  {phase==='problem'&&<p role="alert">{t('未确认结果，请核对授权和用量。不会自动重试。','Result unconfirmed. Check authorization and usage. No automatic retry.')}</p>}
  {steps.map((step,i)=>{
    const {field,requested}=rows[i];
    return <p key={i}><strong>{t(...labels[field])} · {requested.map(k=>field==='years'?k:terms[field][k][locale==='zh'?0:1]).join(' / ')}</strong> {t(guidanceActions[step][0],guidanceActions[step][1])}</p>;
  })}
 </section>;
}
