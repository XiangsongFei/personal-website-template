'use client';
import {useEffect,useState} from 'react';
import {watchAccountSession} from '../../../lib/account/session-change';
import {keys,limit,previewField,privateReview,prepNotes,question,sources,type Fragments,type Source} from '../../../lib/matching/private-review';
import {readWorkspaceSnapshot,useWorkspaceScope} from '../../_components/workspace-draft';
import {useText} from '../talent/shared';

type Props={scope:string;jobs:string[];lang:'zh'|'en'};
export function PrivateComparison({scope,jobs,lang}:Props){
 const t=useText(),workspace=useWorkspaceScope();
 const label=(k:Source)=>t(sources[k][0],sources[k][1]);
 const [items,write]=useState<Fragments>({});
 const [message,say]=useState('');
 const [result,show]=useState<ReturnType<typeof privateReview>>();
 const [before,remember]=useState(jobs);
 if(before!==jobs){remember(jobs);show(undefined);say('');}
 const selected=keys.filter(k=>Object.hasOwn(items,k));
 function clear(){write({});show(undefined);say('');}
 useEffect(()=>{
  const hide=()=>{if(document.hidden)clear();};
  const off=watchAccountSession(clear,true);
  document.addEventListener('visibilitychange',hide);
  window.addEventListener('pagehide',clear);
  return ()=>{off();document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',clear);};
 },[]);
 function change(k:Source,v?:string){
  const next={...items};
  if(v===undefined)delete next[k];else next[k]=v;
  write(next);show(undefined);say('');
 }
 function load(k:Source){
  try{
   const v=previewField(scope,workspace,readWorkspaceSnapshot,k,lang);
   if(!v){say(t('此栏当前语言没有可用内容，可直接填写。','No text in this language. Enter your own excerpt.'));return;}
   change(k,v);
  }catch(e){
   say(e instanceof Error&&e.message==='LONG'?t('此栏较长，请手动摘录。','This section is long. Paste an excerpt.'):
    t('本标签未找到可核对的本人草稿，请手动填写。','No verified local draft in this tab. Enter your own excerpt.'));
  }
 }
 function review(){
  try{
   show(privateReview(jobs,items,selected,true,lang));
   say(t('本次对照已完成。仅使用下列栏目：','Done. Used only: ')+selected.map(k=>label(k)).join(' / '));
  }catch{
   show(undefined);say(t('请填写岗位和每个勾选栏目的依据。','Enter a job and evidence for each selected section.'));
  }
 }
 return <details onToggle={e=>{if(!e.currentTarget.open)clear();}}>
  <summary>{t('使用私人简历片段对照（无需公开）','Compare private résumé excerpts without publishing')}</summary>
  <p>{t('独立于上方展示授权。先勾选栏目，手动填写或按栏读取本标签编辑器中本人草稿，再核对本次使用的文字。请移除联系方式。','Independent of profile sharing. Select sections, enter text or load one section from your editor in this tab. Check the excerpts and remove contact details.')}</p>
  <p>{t('仅本页规则，不调用 AI、计费、投递或保存片段。切到后台、收起或离开即清空。技能或意向请分行或用逗号隔开，叙述性经历、语言和荣誉由本人核对。','Local rules only. No AI, fees, applications or excerpt storage. Hiding, closing or leaving clears this panel. Separate skills or preferences with lines or commas. Review narratives, languages and awards manually.')}</p>
  <fieldset><legend>{t('本次使用的栏目','Sections for this comparison')}</legend>
   {keys.map(k=><div key={k}>
    <label><input type="checkbox" checked={selected.includes(k)} onChange={e=>change(k,e.target.checked?'':undefined)}/>{label(k)}</label>
    {selected.includes(k)&&<>
     {k!=='custom'&&k!=='preferences'&&!items[k]&&<button type="button" onClick={()=>load(k)}>{t('读取本栏供核对','Preview this section')} · {label(k)}</button>}
     <textarea aria-label={label(k)} autoComplete="off" spellCheck={false} rows={3} maxLength={limit} value={items[k]??''} onChange={e=>change(k,e.target.value)}/>
    </>}
   </div>)}
  </fieldset>
  <div className="s8-row">
   <button type="button" disabled={!selected.length||!jobs.some(s=>s.trim())||selected.some(k=>!items[k]?.trim())} onClick={review}>{t('仅授权本次并在本页对照','Allow once and compare locally')}</button>
   <button type="button" disabled={!selected.length} onClick={()=>{clear();say(t('已撤销并清空片段和私人结果。','Revoked. Excerpts and private results cleared.'));}}>{t('撤销并清空私人对照','Revoke and clear private comparison')}</button>
  </div>
  <p role="status">{message}</p>
  {result&&<div className="self-results">{result.map((job,i)=>{const {keywords,needed,plus}=prepNotes(job);return <article key={i}>
   <h3>{t('私人对照 · 岗位','Private comparison · Job')} {i+1}</h3>
   {job.error&&<p>{job.error==='empty'?t('岗位为空或无可读文字。','No readable job text.'):t('请拆分条件后重试。','Split these conditions and retry.')}</p>}
   {(keywords.length+needed.length+plus.length>0)&&<details data-preparation="">
    <summary>{t('简历与面试准备','Résumé and interview preparation')}</summary>
    <p>{t('仅按本次选中的文字整理，不是 AI 评分。缺少依据不等于不会。','Based only on the excerpts selected this time. No AI score. Missing evidence is not a skill gap.')}</p>
    {!!keywords.length&&<p><strong>{t('有同名依据的关键词','Keywords with matching evidence')}</strong> · {keywords.join(' / ')}</p>}
    {!!needed.length&&<p><strong>{t('先核实必需项','Check these requirements first')}</strong> · {needed.join(' · ')}</p>}
    {!!plus.length&&<p><strong>{t('加分项，按实际情况补充','Preferred, add only if accurate')}</strong> · {plus.join(' · ')}</p>}
    {!!keywords.length&&<p>{t('选一个能核实的项目，说明你用什么方法解决了什么问题、如何验证结果。若只是课程接触，请注明。','Choose a verifiable example. Explain the problem, your method and how you checked the result. Label coursework as such.')}</p>}
   </details>}
   {job.rows.map((r,n)=><div key={n} data-comparison={r.status}>
    <strong>{r.label}</strong><blockquote>{r.quote}</blockquote>
    {r.evidence.map((a,j)=><small key={j}>{label(a.field)} · {t('第','Line ')}{a.line}{t('行','')} · {a.term}<br/></small>)}
    <p>{r.status==='waived'?t('明确不要求，不计缺口。','Waived. Not a gap.'):
     r.status==='manual'?t('请核实完整条件，暂不判断。','Review the full clause before deciding.'):
     r.status==='reference'?t('找到同名依据，不代表满足全部要求。','A matching entry does not prove eligibility.'):
     t('尚无直接依据，不等于不具备。','No direct evidence. This does not imply a missing skill.')}</p>
    {r.status==='reference'&&r.kind!=='offered'&&<p>{t('面试准备：你在哪个项目使用过它？说明自己的做法、可验证的结果和局限。','Interview: where did you use it? Explain your own actions, verifiable outcomes and limitations.')}</p>}
    {r.status==='unknown'&&r.kind==='required'&&<p>{t('优先核对必需条件。若确有经历，再在简历中补充对应项目和职责。','Review this requirement first. Only add a project and responsibilities to your résumé if accurate.')}</p>}
   </div>)}
   {job.annotations?.notes.map((v,n)=><p key={n} data-job-note={v.tag}><strong>{v.label}</strong> · {v.quote}</p>)}
   {job.annotations?.manual.map((v,n)=>{const hint=question(v.quote,lang,jobs[i]);return <p key={n}>{t('需人工核对：','Review manually: ')}{v.quote}
    {hint&&<small data-check-group=""><br/>{hint}</small>}</p>})}
  </article>})}</div>}
 </details>;
}
