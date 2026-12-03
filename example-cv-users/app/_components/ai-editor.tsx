'use client';

import {createContext,useContext,useEffect,useRef,useState,type KeyboardEvent} from 'react';
import {AiTask} from './ai-workspace';
import {FileDialog} from './local-file-dialog';
import {useUiLocale} from './ui-locale';
import {useAiMode} from './workspace-draft';
import {aiDraftTarget,aiField,adoptAiDraft,type AiBaseline,type AiDraftSnapshot,type DraftLocation} from '../../lib/ai/draft';
import {translationField,type TranslationSection} from '../../lib/ai/translation-fields';
import {sendsAiRequest,type AiLanguage,type AiMode,type AiTarget} from '../../lib/ai/contract';
import type {LocalDraft} from '../../lib/editor/draft';

export const AiEditorContext=createContext<{
  draft:LocalDraft;module:TranslationSection;baseline:(section?:TranslationSection)=>AiBaseline|undefined;
  editSequence:()=>number;
  adopt:(expected:AiBaseline|undefined,editSequence:number,change:(draft:LocalDraft)=>LocalDraft|undefined,section?:TranslationSection)=>boolean;
}|null>(null);
export function EditorAiActions({location,label}:{location:DraftLocation;label:string}){
  const context=useContext(AiEditorContext),access=useAiMode();
  const {locale}=useUiLocale(),t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const menu=useRef<HTMLDetailsElement>(null),trigger=useRef<HTMLElement>(null);
  const [action,setAction]=useState<{mode:AiMode;source:AiLanguage;before:AiDraftSnapshot;basis:AiBaseline|undefined;editSequence:number;binding:AiTarget|null}>();
  useEffect(()=>{
    function closeOutside(event:PointerEvent){
      const panel=menu.current;
      if(panel?.open&&event.target instanceof Node&&!panel.contains(event.target))panel.open=false;
    }
    document.addEventListener('pointerdown',closeOutside,true);
    return ()=>document.removeEventListener('pointerdown',closeOutside,true);
  },[]);
  if(!context||access==='closed'||!translationField(location.section,location.field??'description'))return null;
  const current=aiField(context.draft,location);
  if(!current)return null;
  const fullActions=(location.field??'description')==='description'&&['introduction','experience','projects'].includes(location.section);
  const choices: [AiMode,AiLanguage,string][]=[
    ...(fullActions?[
      ['refine',locale,t('优化表达','Refine wording')],['generate',locale,t('生成内容','Generate content')],
    ] satisfies [AiMode,AiLanguage,string][]:[]),
    ['translate','zh',t('重新翻译为英文','Translate to English')],['translate','en',t('重新翻译为中文','Translate to Chinese')],
  ];
  function hideMenu(){if(menu.current)menu.current.open=false;}
  function handleEscape(event:KeyboardEvent<HTMLElement>){
    if(event.key==='Escape'&&menu.current?.open){event.preventDefault();hideMenu();trigger.current?.focus();}
  }
  const close=()=>{setAction(undefined);requestAnimationFrame(()=>trigger.current?.focus());};
  return <span className="editor-ai" data-translation-only={!fullActions||undefined}>
    <details className="editor-ai-menu" ref={menu} onBlur={event=>{
      const keyboard=event.currentTarget.closest('.dashboard')?.getAttribute('data-input-modality')!=='pointer';
      if(keyboard&&event.relatedTarget&&!event.currentTarget.contains(event.relatedTarget))hideMenu();
    }}>
      <summary ref={trigger} aria-label={t('AI 操作','AI actions')+' · '+label} onKeyDown={handleEscape}>
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M7 2l1.25 3.75L12 7 8.25 8.25 7 12 5.75 8.25 2 7l3.75-1.25L7 2zm5 7v4m-2-2h4" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" strokeLinecap="round"/></svg>
      </summary>
      <span className="editor-ai-options">{choices.map(([mode,source,name])=><button key={mode+source} type="button"
        aria-haspopup="dialog" onKeyDown={handleEscape} disabled={sendsAiRequest(access)&&mode!=='generate'&&!current[source].trim()}
        onClick={()=>{
          const basis=context.baseline(location.section);
          hideMenu();
          setAction({mode,source,before:current,basis,editSequence:context.editSequence(),binding:aiDraftTarget(location,basis)});
        }}>{name}</button>)}</span>
    </details>
    {action&&<FileDialog title={choices.find(([mode])=>mode===action.mode&&mode!=='translate')?.[2] ??
      t('双向翻译','Translate')} close={close} className="s412-ai-dialog"
      headingAction={<button type="button" className="media-button media-button-subtle" onClick={close}>{t('关闭','Close')}</button>}>
      {sendsAiRequest(access)&&!action.binding?<p role="status">{t('请先加载已保存的本站记录。新记录需先保存后才能发送。','Load a saved record first. New records need to be saved before submitting.')}</p>:
        <AiTask initialMode={action.mode} initialSource={action.source} initialSection={location.section} binding={action.binding}
          editor={{before:action.before,field:location.field??'description',label,apply:(target,suggestion)=>
            context.adopt(action.basis,action.editSequence,latest=>adoptAiDraft(latest,location,action.before,target,suggestion),location.section)}}/>}
    </FileDialog>}
  </span>;
}
