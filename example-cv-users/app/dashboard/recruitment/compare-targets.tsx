'use client';
import {useEffect,useRef,useState} from 'react';
import {watchAccountSession} from '../../../lib/account/session-change';
import {useUiLocale} from '../../_components/ui-locale';
import {useText} from '../talent/shared';
import {labels,terms,valid,type Criterion} from '../../../lib/matching/model';
import {compareJobs} from '../../../lib/matching/self-compare.mjs';
import {jobSpec,comparisonInput,type Line} from '../../../lib/matching/job-text';
import {readMyComparison,type API} from './use-api';
import {describeClauses} from '../../../lib/matching/clause-notes';
import {contrast,question} from '../../../lib/matching/job-contrast';
import {PrivateComparison} from './private-comparison';
import {MultiJobGuidance} from './personal-guidance';
import type {Criteria} from '../../../lib/matching/model';
import './compare-targets.css';

type Outcome={status:string;myQuotes:string[];jobQuote:string;basis:string};
type RecordSet={lines:Line[];unparsed:string[];outcomes:Outcome[];spec?:ReturnType<typeof jobSpec>;message?:string};
const fields=Object.keys(labels) as Criterion[];
const choices=['cities','roles','type'] as const;
export function CompareTargets({api}:{api:API}){
 // A direct account change must discard the entire draft, including preferences
 // and consent, even if no session notification preceded the new scope.
 return <ScopedComparison key={api.scope} api={api}/>;
}
function ScopedComparison({api}:{api:API}){
 const t=useText(),lang=useUiLocale().locale;
 const [texts,set]=useState(['']),[selected,pick]=useState<Criterion[]>([]);
 const [prefs,choose]=useState<Record<string,string>>({});
 const [results,show]=useState<RecordSet[]>([]),[note,say]=useState('');
 const [busy,wait]=useState(false);
 const [guide,guideWith]=useState<Criteria>();
 const current=useRef<AbortController|null>(null);
 const slot='self-jobs-v1:'+api.scope;
 function reset(){
   current.current?.abort();current.current=null;wait(false);show([]);say('');guideWith(undefined);
 }
 useEffect(()=>{
   const hide=()=>{if(document.hidden)reset();};
   const off=watchAccountSession(()=>{reset();set(['']);pick([]);choose({});},true);
   document.addEventListener('visibilitychange',hide);
   window.addEventListener('pagehide',reset);
   return ()=>{current.current?.abort();off();document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',reset);};
 },[]);
 const stamp=[api.scope,api.version,api.paused,lang].join('/');
 const [before,seen]=useState(stamp);
 if(stamp!==before){seen(stamp);show([]);wait(false);say('');guideWith(undefined);}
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

 function issueText(reason:unknown){
   const code=reason instanceof Error?reason.message:'';
   if(code==='NO_CARD')return t('当前没有可用的本人有效授权版本。岗位分析已保留。可展开下方「使用私人简历片段对照」，只填这次想用的技能，无需公开网站。','No current authorized profile. Your jobs are still visible. Open the private résumé section below and enter just the skills you want to compare. No public site required.');
   if(code==='EMPTY_FIELDS')return t('所选字段没有可用内容。请换选字段或补充资料，岗位分析已保留。','No evidence in the selected fields. Select other fields or update your profile. Job analysis is retained.');
   if(code==='BAD_CARD')return t('暂时无法核实本人资料版本，请刷新后重新选择。以下仅为岗位分析。','Could not verify the profile version. Refresh and select again. Only job analysis is shown.');
   if(code==='401')return t('登录已失效，请重新登录后再做本人对照。','Sign in again before comparing with your profile.');
   if(code==='403')return t('当前无法读取本人资料。请核对权限，或仅查看岗位分析。','Profile access is unavailable. Check access or use job analysis only.');
   if(code==='409')return t('当前状态已变化，请刷新并重新选择资料。','The current state has changed. Refresh and reselect the profile fields.');
   if(code==='429')return t('请求较多，请稍后再做本人对照。','Too many requests. Try the profile comparison later.');
   if(reason instanceof Error&&(['TimeoutError','AbortError'].includes(reason.name)||code==='TimeoutError'))return t('读取超时。岗位分析已保留，请重试本人对照。','Profile read timed out. Your job analysis is still available. Retry the comparison.');
   if(/^5\d\d$/.test(code)||code==='offline'||reason instanceof TypeError)return t('资料服务暂不可用。岗位分析已保留，请稍后重试。','Profile service unavailable. Your job analysis is still available. Try again later.');
   return t('本人对照未完成，以下只显示岗位信息。请核对条件后重试。','Profile comparison was not completed. Review the job analysis below and try again.');
 }
 function analyse(value:string):RecordSet {
   const failure=(message:string):RecordSet=>({lines:[],unparsed:[],outcomes:[],message});
   if(!value.trim())return failure(t('此栏为空，已跳过。可补充或移除。','Empty job skipped. Fill it in or remove it.'));
   try{
     const parsed=comparisonInput(value);
     if(!parsed.lines.length&&!parsed.unparsed.length)return failure(t('没有可读的条件，请补充岗位说明。','Add a job description with readable requirements.'));
     const spec=parsed.lines.length?jobSpec(parsed.lines,lang):undefined;
     return {...parsed,spec,outcomes:[]};
   }catch(e){
     return failure(e instanceof Error&&e.message==='LIMIT'
       ?t('此岗位超过 30 条条件，请拆分后再试。','This job exceeds 30 conditions. Split it and try again.')
       :t('无法分析此岗位，请检查原文并分行填写。','Could not parse this job. Check the text and enter one requirement per line.'));
   }
 }
 async function compare(withProfile:boolean){
   reset();
   const plans=texts.map(analyse);
   show(plans);
   if(!withProfile){
     say(t('仅分析岗位，未读取个人资料。未识别的条件请按原文核对。','Job analysis only. No profile was read. Check any unrecognized text manually.'));
     return;
   }
   if(!selected.length||api.paused)return;
   const jobs=plans.flatMap(p=>p.spec?[p.spec]:[]);
   if(!plans.some(p=>p.lines.some(l=>l.field==='skills'||l.field==='roles'))){
     say(t('暂无可对照的技能或岗位方向，请检查标注的原文。','No skill or role available for comparison. Review the marked text.'));return;
   }
   const ctrl=new AbortController();current.current=ctrl;
   wait(true);
   try{
     let guideFacts:Criteria|undefined;
     const result=await compareJobs({action:'compare-my-selected-jobs',authorizedFields:selected,
       preferences:choices.flatMap(field=>prefs[field]?[{field,only:prefs[field]}]:[]),jobs},
       async ({spec}:{spec:unknown})=>{
         const reply=await readMyComparison(api.scope,spec,AbortSignal.any([ctrl.signal,AbortSignal.timeout(9000)]));
         if(reply?.current===null)throw Error('NO_CARD');
         const facts=reply?.current;
         if(!valid(facts))throw Error('BAD_CARD');
         if(!selected.some(field=>field==='years'?facts.years!==null:facts[field].length>0))throw Error('EMPTY_FIELDS');
         if((reply as {personalGuidance?:boolean}).personalGuidance===true)guideFacts=facts;
         return reply;
       });
     if(ctrl.signal.aborted||current.current!==ctrl)return;
     let k=0;
     show(plans.map(p=>p.spec?{...p,outcomes:result[k++]}:p));guideWith(guideFacts);
   }catch(error){
     if(!ctrl.signal.aborted&&current.current===ctrl)say(issueText(error));
   }finally{if(current.current===ctrl){current.current=null;wait(false);}}
 }
 function reason(r:Outcome){
   if(r.status==='not-required')return t('明确不要求，不计作缺失。','Explicitly waived. No gap inferred.');
   if(r.status==='confirmed')return t('符合，已有对应依据。','Matches the selected evidence.');
   if(r.status==='conflict')return t('与明确偏好或已列年限不符。','Conflicts with a stated preference or documented years.');
   return t('需核实。未列出不能说明不具备，请按实际经历补充。','Verify this item. Unlisted information is unknown. Add examples only if accurate.');
 }
 const groups=contrast(results,lang);
 const strength={
  required:t('必需','Required'),preferred:t('加分','Preferred'),optional:t('可选','Optional'),
  waived:t('不要求','Waived'),unknown:t('未标明','Unspecified'),offered:t('岗位提供','Offered')
 };
 return <section className="career-guide self-targets">
  <h2>{t('比较目标岗位','Compare target jobs')}</h2>
  <p>{t('粘贴公开岗位说明，不含个人或内部资料。仅分析岗位无需简历，也不用公开网站。本人对照仅使用所选的已授权字段。规则分析不会投递或修改资料。','Paste public job descriptions without private details. Job analysis needs no résumé or published site. Profile comparison uses only selected authorized fields. Neither action applies or edits your profile.')}</p>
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
  <div className="s8-row">
   <button type="button" disabled={api.paused||!texts.some(s=>s.trim())}
     onClick={()=>void compare(false)}>{t('仅分析岗位','Analyze jobs only')}</button>
   <button type="button" className="s8-primary" disabled={api.paused||!selected.length||busy||!texts.some(s=>s.trim())}
     onClick={()=>void compare(true)}>{busy?t('正在读取…','Reading…'):t('比较选定岗位','Compare selected jobs')}</button>
  </div>
  <p role="status">{note}</p>
  {!api.paused&&<PrivateComparison key={stamp} scope={api.scope} jobs={texts} lang={lang}/>}
  {guide&&<MultiJobGuidance scope={api.scope} facts={guide} jobs={results.map(p=>p.lines.filter(l=>!p.unparsed.includes(l.quote)))} authorizedFields={selected}/>}
  {!!groups.length&&<details data-job-contrast="">
   <summary>{t('对比各岗位的技能要求','Compare skill requirements across jobs')}</summary>
   <p>{t('只列可解析的技能原文。没列出不代表不要求，组合条件请看各岗位的人工核对项。','Only recognized skills appear here. An omission is not a waiver. Review complex wording under each job.')}</p>
   {groups.map(({title,mentions,common})=><div key={title}>
    <strong>{title}</strong>{common&&<small> · {t('各栏标注相同','Same label in every job')}</small>}
    <ul>{mentions.map(({job,quote,kind},i)=><li key={i}>{t('岗位','Job')} {job} · {strength[kind]} · {quote}</li>)}</ul>
   </div>)}
  </details>}
  {results.length>0&&<div className="self-results" role="region" aria-label={t('逐项对照','Comparison evidence')}>
   {results.map((job,j)=>{const {notes,manual}=describeClauses(job.unparsed,lang);return <article key={j}><h3>{t('目标岗位','Target job')} {j+1}</h3>
    {job.message&&<p role="note">{job.message}</p>}
    {!job.outcomes.length&&job.lines.map((line,i)=><div key={i} data-job-only={line.strength}>
      <strong>{job.spec?.conditions[i].quote}</strong><blockquote>{line.quote}</blockquote>
    </div>)}
    {job.outcomes.map((row,i)=><div key={i} data-comparison={row.status}>
      <strong>{row.jobQuote}</strong><blockquote>{job.lines[i].quote}</blockquote>
      <p>{reason(row)}</p>
      {!!row.myQuotes.length&&<small>{row.basis==='my-exclusive-preference'?t('本人限定','My preference'):t('本人授权依据','My profile')} · {row.myQuotes.join(' / ')}</small>}
    </div>)}
    {notes.map((v,i)=><p key={i} data-job-note={v.tag}><strong>{v.label}</strong> · {v.quote}</p>)}
    {!!manual.length&&<details open><summary>{t('请人工核对','Review manually')} ({manual.length})</summary>
      {manual.map((v,i)=>{const hint=question(v.quote,lang,texts[j]);return <p key={i}><strong>{v.label}</strong> · {v.quote}
       {hint&&<small data-check-group=""><br/>{hint}</small>}</p>})}</details>}
   </article>})}
  </div>}
 </section>;
}
