'use client';
import {useEffect,useRef,useState} from 'react';
import {watchAccountSession} from '../../../lib/account/session-change';
import {useUiLocale} from '../../_components/ui-locale';
import {useText} from '../talent/shared';
import {labels,terms,type Criterion} from '../../../lib/matching/model';
import {compareJobs} from '../../../lib/matching/self-compare.mjs';
import {jobSpec,parseJob,type Line} from '../../../lib/matching/job-text';
import {readMyComparison,type API} from './use-api';
import './compare-targets.css';

type Outcome={status:string;myQuotes:string[];jobQuote:string;basis:string};
type RecordSet={lines:Line[];unparsed:string[];outcomes:Outcome[]};
const fields=Object.keys(labels) as Criterion[];
const choices=['cities','roles','type'] as const;
export function CompareTargets({api}:{api:API}){
 const t=useText(),lang=useUiLocale().locale;
 const [texts,set]=useState(['']),[selected,pick]=useState<Criterion[]>([]);
 const [prefs,choose]=useState<Record<string,string>>({});
 const [results,show]=useState<RecordSet[]>([]),[note,say]=useState('');
 const [busy,wait]=useState(false);
 const current=useRef<AbortController|null>(null);
 const slot='self-jobs-v1:'+api.scope;
 function reset(){
   current.current?.abort();current.current=null;wait(false);show([]);say('');
 }
 useEffect(()=>{
   const hide=()=>{if(document.hidden)reset();};
   const off=watchAccountSession(()=>{reset();set(['']);pick([]);choose({});},true);
   document.addEventListener('visibilitychange',hide);
   window.addEventListener('pagehide',reset);
   return ()=>{current.current?.abort();off();document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',reset);};
 },[]);
 const stamp=[api.version,api.paused,lang].join('/');
 const [before,seen]=useState(stamp);
 if(stamp!==before){seen(stamp);show([]);wait(false);say('');}
 useEffect(()=>()=>current.current?.abort(),[stamp]);

 function history(action:'save'|'open'|'remove'){
   reset();
   try{
     if(action==='save'){
       if(!texts.every(v=>v.trim())){say(t('请先填好目标岗位。','Enter a description for every job.'));return;}
       sessionStorage.setItem(slot,JSON.stringify(texts));
       say(t('已在本标签保存目标岗位，不含个人依据。','Jobs saved in this tab without personal evidence.'));
     }else if(action==='open'){
       const saved=JSON.parse(sessionStorage.getItem(slot)??'null');
       if(!Array.isArray(saved)||!saved.length||saved.length>10||!saved.every(s=>typeof s==='string'&&s.length<=6000)){
         say(t('未找到可恢复的岗位。','No saved jobs in this tab.'));return;
       }
       if(texts.some(s=>s.trim())&&!window.confirm(t('替换当前输入？','Replace current inputs?')))return;
       set(saved);pick([]);choose({});
     }else{
       sessionStorage.removeItem(slot);say(t('本标签记录已清除。','Saved jobs cleared.'));
     }
   }catch(error){
     if(!(error instanceof DOMException||error instanceof SyntaxError))throw error;
     say(t('无法使用本标签存储。','Tab storage is unavailable.'));
   }
 }

 async function compare(){
   reset();
   const ctrl=new AbortController();current.current=ctrl;
   wait(true);
   try{
     const plans=texts.map(parseJob);
     const comparable=plans.filter(p=>p.lines.length);
     if(!plans.some(x=>x.lines.some(l=>l.field==='skills'||l.field==='roles'))){
       show(texts.map(value=>({lines:[],unparsed:[value],outcomes:[]})));
       say(t('请检查每个岗位的条件，至少有一项可识别的技能或岗位方向。','Check each job and include at least one recognized skill or role.'));return;
     }
     const result=await compareJobs({action:'compare-my-selected-jobs',authorizedFields:selected,
       preferences:choices.flatMap(field=>prefs[field]?[{field,only:prefs[field]}]:[]),
       jobs:comparable.map(p=>jobSpec(p.lines,lang))},
       ({spec}:{spec:unknown})=>readMyComparison(api.scope,spec,AbortSignal.any([ctrl.signal,AbortSignal.timeout(9000)])));
     if(!ctrl.signal.aborted)show(plans.map(p=>({...p,outcomes:p.lines.length?result[comparable.indexOf(p)]:[]})));
   }catch(error){
     if(!ctrl.signal.aborted)say(error instanceof Error&&error.message==='LIMIT'?
       t('每个岗位最多 30 条条件，请拆分。','Split jobs with more than 30 conditions.'):
       t('请检查岗位内容与本人有效授权版本，重新发起对照。','Check the jobs and your current authorized profile before comparing again.'));
   }finally{if(current.current===ctrl){current.current=null;wait(false);}}
 }
 function reason(r:Outcome){
   if(r.status==='not-required')return t('明确不要求，不计作缺失。','Explicitly waived. No gap inferred.');
   if(r.status==='confirmed')return t('符合，已有对应依据。','Matches the selected evidence.');
   if(r.status==='conflict')return t('与明确偏好或已列年限不符。','Conflicts with a stated preference or documented years.');
   return t('需核实。未列出不能说明不具备，请按实际经历补充。','Verify this item. Unlisted information is unknown. Add examples only if accurate.');
 }
 return <section className="career-guide self-targets">
  <h2>{t('比较目标岗位','Compare target jobs')}</h2>
  <p>{t('粘贴公开岗位说明，不含个人或内部资料。仅对照自己勾选的已授权展示字段。原文留在本页，规则对照不会投递或修改资料。','Paste public job descriptions without private details. Only selected fields of your authorized profile are compared. Local rules never apply or edit your profile.')}</p>
  {texts.map((text,i)=><div key={i}>
    <label>{t('目标岗位','Target job')} {i+1}
      <textarea rows={4} maxLength={6000} value={text} placeholder={t('粘贴岗位说明，建议每行一项条件','Paste a job description, ideally one condition per line')}
        onChange={e=>{reset();set(texts.map((v,j)=>i===j?e.target.value:v));}}/>
    </label>
    {texts.length>1&&<button type="button" onClick={()=>{reset();set(texts.filter((_,j)=>i!==j));}}>{t('移除此岗位','Remove job')} {i+1}</button>}
  </div>)}
  <div className="s8-row">
   <button type="button" disabled={texts.length===10} onClick={()=>{reset();set([...texts,'']);}}>{t('添加岗位','Add job')} ({texts.length}/10)</button>
   <button type="button" onClick={()=>history('save')}>{t('仅本标签保存岗位','Save jobs in this tab')}</button>
   <button type="button" onClick={()=>history('open')}>{t('重新打开岗位','Reopen jobs')}</button>
   <button type="button" onClick={()=>history('remove')}>{t('清除保存记录','Clear saved jobs')}</button>
  </div>
  <fieldset><legend>{t('使用本人当前授权资料','Use my currently authorized profile')}</legend>
   <div className="s8-row">{fields.map(k=><label key={k}>
    <input type="checkbox" checked={selected.includes(k)} onChange={e=>{reset();pick(e.target.checked?[...selected,k]:selected.filter(x=>x!==k));}}/>{t(...labels[k])}
   </label>)}</div>
  </fieldset>
  <details><summary>{t('我的限定偏好','My strict preferences')}</summary>
   {choices.map(k=><label key={k}>{t(...labels[k])}<select value={prefs[k]??''} onChange={e=>{reset();choose({...prefs,[k]:e.target.value});}}>
     <option value="">{t('不限制','No restriction')}</option>
     {Object.entries(terms[k]).map(([v,s])=><option key={v} value={v}>{t(s[0],s[1])}</option>)}
   </select></label>)}
  </details>
  <button type="button" className="s8-primary" disabled={!selected.length||busy||texts.some(s=>!s.trim())}
    onClick={()=>void compare()}>{busy?t('正在读取…','Reading…'):t('比较选定岗位','Compare selected jobs')}</button>
  <p role="status">{note}</p>
  {results.length>0&&<div className="self-results" role="region" aria-label={t('逐项对照','Comparison evidence')}>
   {results.map((job,j)=><article key={j}><h3>{t('目标岗位','Target job')} {j+1}</h3>
    {job.outcomes.map((row,i)=><div key={i} data-comparison={row.status}>
      <strong>{row.jobQuote}</strong><blockquote>{job.lines[i].quote}</blockquote>
      <p>{reason(row)}</p>
      {!!row.myQuotes.length&&<small>{row.basis==='my-exclusive-preference'?t('本人限定','My preference'):t('本人授权依据','My profile')} · {row.myQuotes.join(' / ')}</small>}
    </div>)}
    {!!job.unparsed.length&&<details><summary>{t('请人工核对','Review manually')} ({job.unparsed.length})</summary>
      {job.unparsed.map((s,i)=><p key={i}>{s}</p>)}</details>}
   </article>)}
  </div>}
 </section>;
}
