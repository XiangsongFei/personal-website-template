'use client';
import {useEffect, useEffectEvent, useRef, useState} from 'react';
import {useText} from '../talent/shared';
import {useUnsaved} from '../talent/unsaved';
import {rememberDraft,resumeDraft} from '../../../lib/recruitment-review/draft-navigation.mjs';
import {selectedSourceNeedsChoice} from '../../../lib/recruitment-review/source-mode.mjs';
import {useUiLocale} from '../../_components/ui-locale';

const operations = {
  JD_GENERATE: ['生成岗位说明','Generate job description'],
  JD_OPTIMIZE: ['优化岗位说明','Improve job description'],
  REQUIREMENTS_EXTRACT: ['整理岗位条件','Extract requirements'],
  AUTHORIZED_PROFILE_SUMMARY: ['整理授权资料','Summarise authorised facts'],
  INTERVIEW_QUESTIONS: ['准备面试问题','Prepare interview questions'],
  INVITATION_DRAFT: ['起草邀请','Draft invitation']
} as const;
type Task = keyof typeof operations;
type Subject = {id:string; revision:number};
type Props = {org:string; scope:string; job?:Subject; card?:Subject & {contact:boolean}};
type Action = 'load'|'generate'|'save'|'adopt'|'undo';
type Row = {
  interactive?:boolean;
  version:number; request:string; action:Action; adopted?:boolean; proposal?:string;
  replaceField?:string;brief?:string;history?:{version:number;proposal:string;text:string;replaceField?:string;brief?:string;source:{id:string;text:string}[]}[];
  text?:string; suggestion?:string; source:{id:string;text:string}[];
  lines?:{sources:string[];text:string}[]; issues?:string[]; mode:string;
  usage:{calls:number;outstanding:number}; editIssues?:string[]; review?:string[];
  facts?:{source:string;span:string;kind:string}[];
};

export function MaterialPanel(props:Props) {
  const t=useText(), {locale}=useUiLocale();
  const {card,job,scope,org}=props;
  const tasks:Task[]=card?['AUTHORIZED_PROFILE_SUMMARY']:['JD_GENERATE','JD_OPTIMIZE','REQUIREMENTS_EXTRACT'];
  if(card&&job) {
    tasks.push('INTERVIEW_QUESTIONS');
    if(card.contact) tasks.push('INVITATION_DRAFT');
  }
  const [open,setOpen]=useState(false);
  const [chosen,choose]=useState<Task>(tasks[0]);
  const task=tasks.includes(chosen)?chosen:tasks[0];
  const dirty=useRef(false);
  const discard=()=>!dirty.current||window.confirm(t('放弃未保存的建议修改？','Discard unsaved edits?'));
  const [draftJob,start]=useState('');
  const [transfer,setTransfer]=useState<{key:string;source:string}>();
  const [pointerLost,warn]=useState(false);
  // Session-only navigation handle. Store no source, company name, response or instruction.
  const pointer=['company-new-draft',scope,org,job?.id].join(':');
  function switchSource(mode:'new'|'selected'|'resume',source=''){
    let next=mode==='new'?crypto.randomUUID():'';
    let nextTask=task;
    if(mode==='resume'){
      try{
        const match=resumeDraft(sessionStorage,pointer,locale,task);
        if(!match){warn(true);return;}
        next=match.id;nextTask=match.task as Task;
      }catch{warn(true);return;}
    }
    // Same React key means no remount. Do not silently clear the dirty flag.
    if(next===draftJob&&nextTask===task){warn(false);return;}
    if(source){
      if(mode!=='new'||card||!window.confirm(t('仅复制刚填写的原文，不带入已选岗位、建议或未保存的草稿。继续吗？','Use only these notes, discarding any unsaved draft and excluding the selected job?')))return;
    }else if(!discard())return;
    choose(nextTask);
    setTransfer(source?{key:[pointer,job?.revision,task,locale,next].join(':'),source}:undefined);
    dirty.current=false;warn(false);start(next);
  }
  function remember(){
    if(!draftJob)return;
    try{rememberDraft(sessionStorage,pointer,locale,task,draftJob);warn(false);}
    catch{warn(true);}
  }
  return <section className="career-guide">
    <button type="button" aria-expanded={open} onClick={()=>{
      if(open&&!discard())return;
      dirty.current=false;setOpen(!open);
    }}>{card?t('资料助手','Profile Assistant'):t('岗位助手','Job Assistant')}</button>
    {open&&<>
      {!card&&<div className="s8-row">
        <button type="button" onClick={()=>switchSource('new')}>{t('新建独立岗位私稿','Start a separate job draft')}</button>
        <button type="button" aria-pressed={!draftJob} onClick={()=>switchSource('selected')}>{t('沿用已选岗位','Use selected job')}</button>
        <button type="button" onClick={()=>switchSource('resume')}>{t('继续本标签最近的新岗位私稿','Resume last new draft in this tab')}</button>
      </div>}
      {pointerLost&&<p role="alert">{t('本标签当前语言没有可用的草稿链接，请保留当前输入。','No draft link is available in this tab for this language. Keep your current input.')}</p>}
      <select aria-label={t('辅助任务','Assistant task')} value={task} onChange={e=>{
        if(!discard())return;
        dirty.current=false;choose(e.target.value as Task);
      }}>
        {tasks.map(k=><option key={k} value={k}>{t(operations[k][0],operations[k][1])}</option>)}
      </select>
      {card&&!job&&<p>{t('如需面试或邀请草稿，请从已保存岗位查看授权资料。','Open this profile from a saved job for interview or invitation drafts.')}</p>}
      <MaterialDraft key={[scope,org,job?.id,job?.revision,card?.id,card?.revision,task,locale,draftJob].join(':')}
        {...props} initial={transfer?.key===[pointer,job?.revision,task,locale,draftJob].join(':')?transfer.source:''}
        clearTransfer={()=>setTransfer(undefined)} newFromNotes={source=>switchSource('new',source)}
        draftJob={draftJob} onSaved={remember} task={task} language={locale} onDirty={value=>{dirty.current=value;}}/>
    </>}
  </section>;
}

function MaterialDraft({scope,org,job,card,language,task,onDirty,draftJob,onSaved,initial,clearTransfer,newFromNotes}:Props&{
  initial:string;clearTransfer:()=>void;newFromNotes:(source:string)=>void;
  draftJob:string;onSaved:()=>void;
  language:string;task:Task;onDirty:(dirty:boolean)=>void
}){
  const t=useText();
  const [row,put]=useState<Row>(),[text,edit]=useState(''),[saved,checkpoint]=useState('');
  const [usagePending,markUsagePending]=useState(false);
  const [note,notify]=useState(''),[problem,report]=useState(false);
  const [confirmed,confirm]=useState(false),[pending,pause]=useState<Action>();
  const active=useRef<AbortController|null>(null);
  const retry=useRef<{key:string;id:string}|null>(null);
  const [brief,setBrief]=useState('');
  const originalBrief=row?.brief??'';
  const [replaceField,replace]=useState('');
  const sourceChanged=brief!==originalBrief||replaceField!==(row?.replaceField??'');
  const clarify=!card&&!draftJob&&selectedSourceNeedsChoice(brief,replaceField);
  const noSource=!!(draftJob||replaceField)&&!brief.trim();
  function editNotice(nextBrief:string,nextText:string,nextField=replaceField){
    confirm(false);report(false);
    if(nextBrief!==originalBrief||nextField!==(row?.replaceField??'')){
      notify(t('原文已修改，请重新生成并核对。','Source changed. Generate again and review.'));
    }else if(row?.action==='generate'||nextText!==saved){
      notify(t('已修改，尚未保存。','Edited, not saved.'));
    }else{
      notify(row&&row.version>0?t('与已保存版本一致。','Matches the saved version.'):'');
    }
  }
  const draftChanged=text!==saved||row?.action==='generate';
  const dirty=sourceChanged||draftChanged;
  const changedNumbers=row?.editIssues?.some(issue=>issue==='NUMBERS'||issue==='CLAIM_CHANGED');
  // Opening the assistant starts a read. Switching the source cancels that
  // read on unmount. Only unsaved edits and in-flight mutations need confirmation.
  const protectChanges=dirty||!!pending&&pending!=='load';
  useUnsaved(protectChanges);
  useEffect(()=>{onDirty(protectChanges);},[protectChanges,onDirty]);
  async function perform(action:Action){
    if(active.current||(action==='generate'&&(clarify||noSource)))return;
    if(((action==='load'&&dirty)||(action==='generate'&&draftChanged))&&
       !window.confirm(t('放弃当前未保存的文字？','Discard the unsaved text?')))return;
    const liveDraft=action==='generate'&&row?.mode==='provider'&&row.interactive===true&&!!draftJob;
    if(liveDraft&&!window.confirm(t(
      '确认这份新岗位原文仅含虚构业务要求，不含个人资料。发送至真实模型将占用企业试点额度。继续吗？',
      'Confirm that this new job contains only fictional requirements and no personal data. Send it to the live model using company pilot quota?')))return;
    const expected=row?.version??0;
    const value={
      op:'reviewMaterial',org,task,language,action,expected,
      ...(action==='generate'&&!card&&brief.trim()?{brief:brief.trim()}:{}),
      ...(action==='generate'&&replaceField?{replaceField}:{}),
      ...(draftJob?{draftJob}:task==='AUTHORIZED_PROFILE_SUMMARY'?{}:{job:job?.id,version:job?.revision}),
      ...(card?{card:card.id,consent:card.revision}:{}),
      ...(['save','adopt'].includes(action)?{text,proposal:row?.proposal}:{}),
      confirmed:action==='generate'?!!liveDraft:action==='undo'||confirmed
    };
    const key=JSON.stringify(value);
    const request=retry.current?.key===key?retry.current.id:crypto.randomUUID();
    if(action!=='load') retry.current={key,id:request};
    const ctrl=new AbortController();active.current=ctrl;
    pause(action);notify('');report(false);
    try{
      const response=await fetch('/api/recruitment',{
        method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',
        headers:{'Content-Type':'application/json','X-Workspace-Draft-Scope':scope},
        signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(24000)]),
        body:JSON.stringify({...value,request})
      });
      if(!response.ok){
        if(response.status===422&&action==='generate'&&response.headers.get('content-type')?.includes('application/json')){
          const failure=await response.json();
          if(failure&&typeof failure==='object'&&'code' in failure&&
              (failure.code==='OUTPUT_TRUNCATED'||failure.code==='NO_USABLE_OUTPUT'))throw Error(failure.code);
        }
        throw Error(String(response.status));
      }
      const next:Row=await response.json();
      if(active.current!==ctrl)return;
      const writing=action!=='load'&&action!=='generate';
      if(next.action!==action||next.request!==request||!Number.isSafeInteger(next.version)||
         (writing&&(next.version!==expected+1||next.text!==text||next.adopted!==(action==='adopt'))))
        throw Error('RECEIPT');
      const copied=action==='load'&&draftJob&&initial&&next.version===0;
      markUsagePending(false);
      put(next);setBrief(copied?initial:next.brief??'');
      if(initial)clearTransfer();
      replace(next.replaceField??'');confirm(false);retry.current=null;
      if(action==='save'&&draftJob)onSaved();
      if(action==='generate'){
        edit(next.suggestion??'');
        notify(t('建议尚未保存，请核对来源。','Unsaved suggestion. Review the sources.'));
      }else{
        edit(next.text??'');checkpoint(next.text??'');
        notify(copied?t('已复制这段原文，请核对后生成。','Only the supplied notes were copied. Review before generation.'):action==='load'?t('已读取当前版本。','Current version loaded.'):
          action==='adopt'?t('已确认采用，仅限私稿。','Adopted in the private draft only.'):
          action==='undo'?t('已撤销采用，保留草稿。','Adoption undone. Draft retained.'):
          t('服务端已保存私稿。','Private draft saved on server.'));
      }
    }catch(error){
      if(active.current!==ctrl)return;
      const code=error instanceof Error?error.message:'';
      if(code==='403'||code==='404'){
        put(undefined);setBrief('');edit('');checkpoint('');confirm(false);
      }
      if(action==='generate')markUsagePending(true);
      report(true);
      notify(code==='409'?t('版本冲突，请复制修改后重新读取。','Version conflict. Copy your edits and reload.'):
        code==='403'||code==='404'?t('权限已变更或助手已关闭。','Access changed or assistant disabled.'):
        code==='429'?t('当前企业试验额度不足。','Enterprise test limit reached.'):
        code==='OUTPUT_TRUNCATED'?t('输出达到上限，回答不完整。原草稿已保留，未自动重试。请先核对用量。','The output limit was reached. Your draft is unchanged. No automatic retry. Check usage first.'):
        code==='NO_USABLE_OUTPUT'?t('有用量记录，但未收到可用正文。原草稿已保留，未自动重试。','Usage was recorded without usable text. Your draft is unchanged. No automatic retry.'):
        code==='422'?t('请先核实来源和正文。','Review the source and draft.'):
        action==='load'?t('读取失败，请重试。','Read failed. Retry.'):
        action==='generate'?t('未确认生成结果，请核对用量。','Generation unconfirmed. Check usage.'):
        t('保存未确认，请重读核对。','Save unconfirmed. Reload to verify.'));
    }finally{
      if(active.current===ctrl){active.current=null;pause(undefined);}
    }
  }
  const initialRead=useEffectEvent(()=>perform('load'));
  useEffect(()=>{
    let mounted=true;
    queueMicrotask(()=>{if(mounted)void initialRead();});
    return ()=>{mounted=false;active.current?.abort();active.current=null;};
  },[]);
  return <div data-editing={protectChanges}>
    <p>{draftJob?t('新岗位只使用下方完整原文，不读取已选岗位。保存仅写入独立私稿。','New job: only your complete text below is used. The selected job is excluded.'):
      t('沿用已保存的岗位和授权资料，不会发布、发送或更新岗位。','Uses saved job and authorised facts only. Never publishes, sends or updates the job.')}</p>
    <p role={problem?'alert':'status'}>{pending==='load'?t('读取中…','Loading…'):
      pending==='generate'?t('生成中…','Generating…'):
      pending?t('保存中…','Saving…'):note}</p>
    <button type="button" disabled={!!pending} onClick={()=>void perform('load')}>{t('重新读取','Reload')}</button>
    {pending==='generate'&&<button type="button" onClick={()=>{
      active.current?.abort();active.current=null;pause(undefined);markUsagePending(true);
      notify(t('已取消等待。请先核对用量。','Stopped waiting. Check usage before retrying.'));
    }}>{t('取消','Cancel')}</button>}
    {row&&<fieldset disabled={!!pending}>
      <legend>{row.mode==='simulated'?t('模拟结果','Simulation'):row.mode==='provider'?t('真实模型 · 待人审','Live model · Human review'):t('待人审','Human review')} · v{row.version}</legend>
      {draftJob&&row.mode==='provider'&&<small>{row.interactive?
        t('仅限虚构岗位，请勿输入个人资料。','Fictional jobs only. Do not enter personal data.'):
        t('仅可使用预先核准的测试原文。','Only pre-approved sample briefs are enabled.')}</small>}
      {usagePending?<small>{t('最新用量待核对，请保留编辑内容后重新读取。','Latest usage unconfirmed. Keep your edits before reloading.')}</small>:
      <small>{t('个人试验次数','My test calls')} {row.usage.calls} · {t('待核金额（纳美元）','Pending (nano-USD)')} {row.usage.outstanding}</small>}
      {!sourceChanged&&row.source.length>0&&<>
        <p>{t('原文依据','Sources')}</p>
        {row.source.map(v=><p key={v.id}><b>{v.id}</b> {v.text}</p>)}
      </>}
      {!card&&!draftJob&&<label>{t('如何处理已选岗位','How to use the selected job')}
        <select value={replaceField} onChange={e=>{
          replace(e.target.value);editNotice(brief,text,e.target.value);
        }}>
          <option value="">{t('补充原文，保留已有条件','Add notes and keep existing criteria')}</option>
          <option value="title">{t('只替换岗位名称','Replace job title only')}</option>
          <option value="roles">{t('只替换岗位方向','Replace role categories only')}</option>
          <option value="skills">{t('只替换技能条件','Replace skills only')}</option>
          <option value="cities">{t('只替换工作地点','Replace locations only')}</option>
          <option value="type">{t('只替换工作类型','Replace work type only')}</option>
          <option value="years">{t('只替换经验年限','Replace years of experience only')}</option>
        </select></label>}
      {!card&&!draftJob&&replaceField&&<p>{t('其他已选岗位条件保持不变。若更换整份岗位，请新建独立私稿。','Other selected job criteria remain unchanged. Start a separate draft for a different job.')}</p>}
      {!card&&<label>{draftJob?t('新岗位完整原文','Full text for the new job'):replaceField?
          t('替换字段的完整内容','Complete replacement text'):t('补充岗位原文（可选）','Additional job notes (optional)')}
        <textarea maxLength={1800} rows={3} value={brief} onChange={e=>{
          setBrief(e.target.value);editNotice(e.target.value,text);
        }}/>
      </label>}
      {!card&&!draftJob&&brief.trim()&&<button type="button" onClick={()=>newFromNotes(brief)}>
        {t('只用这一段新建','Start with only these notes')}
      </button>}
      {clarify&&<p role="alert">{t('原文看起来包含新岗位。请选择“只用这一段新建”，或仅填写所选字段的内容。','These notes look like a new job. Start with only these notes, or enter just the selected field.')}</p>}
      {noSource&&<p>{t('请先提供明确的岗位原文。','Enter the job text first.')}</p>}
      {!dirty&&!!row.history?.length&&<details>
        <summary>{t('最近的私人版本','Recent private versions')}</summary>
        {row.history.map(older=><div key={older.version}>
          <p>v{older.version}</p><pre>{older.text}</pre>
          <button type="button" onClick={()=>{
            put({...row,action:'generate',adopted:false,proposal:older.proposal,source:older.source,brief:older.brief,replaceField:older.replaceField,
              lines:[],review:[],facts:[],editIssues:[]});
            setBrief(older.brief??'');replace(older.replaceField??'');edit(older.text);confirm(false);
            notify(t('已载入旧稿，保存后生成新版本。','Previous draft loaded. Save to create a new version.'));
          }}>{t('恢复到编辑区','Restore to editor')}</button>
        </div>)}
      </details>}
      <button type="button" disabled={clarify||noSource} onClick={()=>void perform('generate')}>
        {row.proposal?t('重新生成建议','Regenerate suggestion'):task==='JD_OPTIMIZE'?t('优化岗位说明','Improve job description'):t('生成建议','Generate suggestion')}
      </button>
      {row.proposal&&<>
        {sourceChanged?<p>{t('以下为上次原文的私人草稿，可继续编辑。恢复原文或重新生成后才能保存。','This private draft uses the previous source. Restore that source or regenerate before saving.')}</p>:<>
        {!!row.review?.length&&<section aria-label={t('待人工核对','Needs human review')}>
          <p>{t('以下问题需要人工确认。需要补充时请修改原文再生成，不要猜测。','Confirm these issues manually. If information is missing, update the source and regenerate instead of guessing.')}</p>
          <ul>{row.review.map((hint,i)=><li key={i}>{hint}</li>)}</ul>
        </section>}
        <details><summary>{t('原始建议与来源','Suggestion and sources')}</summary>
          {row.facts?.map((f,i)=><p key={'fact-'+i}>{f.source} · {f.kind} · {f.span}</p>)}
          {row.lines?.map((v,i)=><p key={i}>{v.sources.join(', ')} · {v.text}</p>)}
        </details>
        <p>{t('原文与改写均需人工核实。','Verify all sources and edits manually.')} {row.issues?.length?t('系统未独立验证全部事实。','Not all facts could be independently verified.'):null}</p>
        {!dirty&&changedNumbers&&<p role="alert">{t('金额、单位、角色或要求与原建议不一致。请更正或修改原文后重新生成。','Amount, unit, role or condition changed. Correct the edit or revise the source and generate again.')}</p>}
        {!dirty&&row.editIssues?.includes('WORDING_OR_FACT')&&
          <p>{t('已改变措辞，请逐行对照来源。','Wording changed. Compare each line against its source.')}</p>}
        </>}
        <label>{t('私人草稿','Private draft')}
          <textarea aria-label={t('私人草稿','Private draft')} rows={6} maxLength={4000} value={text} onChange={e=>{
            edit(e.target.value);editNotice(brief,e.target.value);
          }}/>
        </label>
        <button type="button" disabled={sourceChanged||!draftChanged||!text.trim()} onClick={()=>void perform('save')}>
          {t('保存私人草稿','Save private draft')}</button>
        {dirty&&<button type="button" onClick={()=>void perform('load')}>{t('取消修改','Discard edits')}</button>}
        {!dirty&&row.version>0&&(row.adopted?
          <button type="button" onClick={()=>void perform('undo')}>{t('撤销采用','Undo adoption')}</button>:
          <><label><input type="checkbox" checked={confirmed} onChange={e=>confirm(e.target.checked)}/>
            {t('已逐项核对原文、条件、数字和不确定项','I verified sources, conditions, numbers and uncertainties.')}</label>
          <button type="button" disabled={!confirmed||changedNumbers} onClick={()=>void perform('adopt')}>{t('确认采用到私稿','Adopt in private draft')}</button></>)}
      </>}
    </fieldset>}
  </div>;
}
