'use client';
import {useEffect,useRef,useState} from 'react';
import {useText} from '../talent/shared';
import {useUiLocale} from '../../_components/ui-locale';
import {evidenceDigest,guidanceActions,selectedEvidence} from '../../../lib/matching/guidance';
import {empty,valid,labels,terms,type Criteria,type Criterion} from '../../../lib/matching/model';
import type {Line} from '../../../lib/matching/job-text';
import {watchAccountSession} from '../../../lib/account/session-change';

type Action=keyof typeof guidanceActions;
type Phase='idle'|'waiting'|'problem'|'done';
type GuidanceProps={spec:Criteria;facts:Criteria;scope:string;authorizedFields?:Criterion[]};
export function PersonalGuidance(props:GuidanceProps){
 return <GuidancePanel key={JSON.stringify([props.scope,props.spec,props.facts,props.authorizedFields])} {...props}/>;
}
function GuidancePanel({spec,facts,scope,authorizedFields}:GuidanceProps){
 const {locale}=useUiLocale(),t=useText();
 const [keys,set]=useState<Criterion[]>([]);
 const [steps,show]=useState<Action[]>([]);
 const [phase,setPhase]=useState<Phase>('idle');
 const status=useRef<Phase>('idle');
 const active=useRef<AbortController|null>(null);
 const dispatched=useRef(false);
 function mark(next:Phase){status.current=next;setPhase(next);}
 const fields=(Object.keys(labels) as Criterion[]).filter(k=>(!authorizedFields||authorizedFields.includes(k))&&(k==='years'?spec.years!==null:spec[k].length));
 const rows=selectedEvidence(spec,facts,keys);
 useEffect(()=>{
   const clear=()=>{
     // An abort cannot prove the remote request did not run. Only a request
     // still in local preparation can return to idle without a receipt.
     const prior=status.current;
     const inFlight=dispatched.current;
     active.current?.abort();active.current=null;
     dispatched.current=false;
     mark(prior==='waiting'?(inFlight?'problem':'idle'):prior);
     set([]);show([]);
   };
   const hidden=()=>{if(document.hidden)clear();};
   const off=watchAccountSession(()=>{clear();mark('problem');},true);
   document.addEventListener('visibilitychange',hidden);window.addEventListener('pagehide',clear);
   return ()=>{active.current?.abort();off();document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',clear);};
 },[]);
 async function explain(){
   if(!rows.length||status.current!=='idle'||active.current||!window.confirm(t(
    '仅发送所选条件和已授权的对应依据，使用个人 AI 额度。继续吗？',
    'Use personal AI quota to send only the chosen criteria and matching authorized evidence?')))return;
   mark('waiting');
   const ctrl=new AbortController();active.current=ctrl;dispatched.current=false;
   try{
     const digest=await evidenceDigest(rows),request=crypto.randomUUID();
     if(ctrl.signal.aborted||active.current!==ctrl)return;
     dispatched.current=true;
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
   finally{if(active.current===ctrl){active.current=null;dispatched.current=false;}}
 }
 return <section className="career-guide">
  <h3>{t('AI 求职准备建议','AI preparation tips')}</h3>
  <p>{t('仅供本人参考，用于准备真实经历示例或待核对的问题，不评估录用资格，不会联系企业或更改简历。','Prepare real experience examples or questions to verify. This is not an eligibility assessment. No employer contact or résumé changes.')}</p>
  <p>{t('使用个人 AI 额度。只有主动确认才发送下列已选择的结构化条件与匹配依据；不发送岗位原文、私人简历片段、姓名或联系方式。','Uses personal AI quota. Only explicit confirmation sends the selected structured criteria and matching evidence below; no pasted JD, private résumé excerpts, name or contacts.')}</p>
  <fieldset disabled={phase!=='idle'}><legend>{t('选择本次使用的依据','Select evidence for this request')}</legend>
    {fields.map(k=><label key={k}><input type="checkbox" checked={keys.includes(k)}
      onChange={e=>set(e.target.checked?[...keys,k]:keys.filter(f=>f!==k))}/>{t(...labels[k])}</label>)}
    {rows.length>0&&<div aria-label={t('本次发送预览','Request preview')}>
      {rows.map(row=><p key={row.id}>
       {t(...labels[row.field])} · {row.requested.map(k=>row.field==='years'?k:terms[row.field][k][locale==='zh'?0:1]).join(' / ')} · {
        row.listed?t('已授权的匹配依据：','Matching authorized evidence: ')+row.observed.map(k=>row.field==='years'?k:terms[row.field][k][locale==='zh'?0:1]).join(' / '):
          t('尚无匹配依据（不代表缺失）','No matching evidence (not a missing qualification)')}
      </p>)}
    </div>}
    <button type="button" disabled={!rows.length} onClick={()=>void explain()}>{t('获取准备建议','Get preparation tips')}</button>
  </fieldset>
  {phase==='waiting'&&<p role="status">{t('正在生成…','Generating…')}</p>}
  {phase==='done'&&!steps.length&&<p role="status">{t('本次已完成，建议显示已清空，不会重复发送。','This request completed. Its display was cleared; it will not be sent again.')}</p>}
  {phase==='problem'&&<p role="alert">{t('未确认结果，请核对授权和用量。不会自动重试。','Result unconfirmed. Check authorization and usage. No automatic retry.')}</p>}
  {steps.map((step,i)=>{
    const {field,requested}=rows[i];
    return <p key={i}><strong>{t(...labels[field])} · {requested.map(k=>field==='years'?k:terms[field][k][locale==='zh'?0:1]).join(' / ')}</strong> {t(guidanceActions[step][0],guidanceActions[step][1])}</p>;
  })}
 </section>;
}

// One recognized, non-waived condition at a time. Never flatten several JD
// requirements or send raw text to the model. A user chooses both the job and
// the exact condition, then opts in through GuidancePanel.
type MultiProps={scope:string;facts:Criteria;jobs:Line[][];authorizedFields:Criterion[]};
export function guideOptions(jobs:Line[][],authorizedFields:Criterion[]){
 return jobs.flatMap((lines,job)=>lines.flatMap((line,index)=>{
  if(line.strength==='waived'||!authorizedFields.includes(line.field)||
     !['skills','roles'].includes(line.field)||!line.values.every(v=>typeof v==='string'))return [];
  // A single OR group stays a group. Other requirements remain independent.
  const spec={...empty(),[line.field]:line.values,skillMode:'any' as const};
  return valid(spec)?[{job,index,spec,field:line.field as Criterion,quote:line.quote}]:[];
 }));
}
export function MultiJobGuidance(props:MultiProps){
 return <MultiGuidePanel key={JSON.stringify([props.scope,props.facts,props.jobs,props.authorizedFields])} {...props}/>;
}
function MultiGuidePanel({scope,facts,jobs,authorizedFields}:MultiProps){
 const t=useText(),[choice,setChoice]=useState('');
 const options=guideOptions(jobs,authorizedFields),selected=options.find(o=>choice===o.job+'-'+o.index);
 return <section className="career-guide">
  <h3>{t('选一个岗位条件获取 AI 准备建议','AI preparation for a selected job criterion')}</h3>
  <p>{t('逐岗位自主选择。仅支持已识别的工作技能或岗位方向，不作整体资格判断，也不会批量调用模型。','Choose one job and criterion. Only recognized skills or roles are eligible; no overall eligibility judgement or batch requests.')}</p>
  {options.length>0?<label>{t('岗位与条件','Job and criterion')}<select value={choice} onChange={e=>setChoice(e.target.value)}>
   <option value="">{t('请选择','Choose')}</option>
   {options.map(o=><option key={o.job+'-'+o.index} value={o.job+'-'+o.index}>{t('岗位','Job')} {o.job+1} · {o.quote}</option>)}
  </select></label>:<p>{t('暂无已选择的技能或岗位方向可用于 AI 建议。','No selected skill or role is available for AI guidance.')}</p>}
  {selected&&<PersonalGuidance key={choice} scope={scope} facts={facts} spec={selected.spec} authorizedFields={[selected.field]}/>}
 </section>;
}
