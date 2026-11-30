'use client';

import {createContext,useContext,useState} from 'react';
import {AiTask} from './ai-workspace';
import {useFileDialog,FileDialog} from './local-file-dialog';
import {useUiLocale} from './ui-locale';
import {useAiMode} from './workspace-draft';
import {aiDraftTarget,aiField,adoptAiDraft,type AiBaseline,type AiDraftSnapshot,type DraftLocation} from '../../lib/ai/draft';
import type {AiLanguage,AiMode,AiTarget} from '../../lib/ai/contract';
import type {LocalDraft} from '../../lib/editor/draft';

export const AiEditorContext=createContext<{
  draft:LocalDraft;baseline:()=>AiBaseline|undefined;
  editSequence:()=>number;
  adopt:(expected:AiBaseline|undefined,editSequence:number,change:(draft:LocalDraft)=>LocalDraft|undefined)=>boolean;
}|null>(null);
export function EditorAiActions({location,label}:{location:DraftLocation;label:string}){
  const context=useContext(AiEditorContext),access=useAiMode(),dialog=useFileDialog();
  const {locale}=useUiLocale(),t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const [action,setAction]=useState<{mode:AiMode;source:AiLanguage;before:AiDraftSnapshot;basis:AiBaseline|undefined;editSequence:number;binding:AiTarget|null}>();
  if(!context||access==='closed')return null;
  const current=aiField(context.draft,location);
  if(!current)return null;
  const close=()=>{setAction(undefined);dialog.close();};
  return <div className="editor-ai" role="group" aria-label={t('此描述的 AI 工具','AI tools for this description')}>
    {([
      ['refine',locale,t('AI 优化','AI refine')],['generate',locale,t('AI 生成','AI generate')],
      ['translate','zh',t('翻译成英文','Translate to English')],['translate','en',t('翻译成中文','Translate to Chinese')],
    ] as const).map(([mode,source,name])=><button key={mode+source} type="button" className="dashboard-action dashboard-action-text"
      aria-haspopup="dialog" disabled={access==='mock'&&mode!=='generate'&&!current[source].trim()}
      onClick={event=>{
        const basis=context.baseline();
        setAction({mode,source,before:current,basis,editSequence:context.editSequence(),binding:aiDraftTarget(location,basis)});dialog.show(event);
      }}>{name}</button>)}
    {dialog.open&&action&&<FileDialog title={label+' · '+t('AI 助手','AI assistant')} close={close} className="s412-ai-dialog">
      {access==='mock'&&!action.binding?<p role="status">{t('请先加载已保存的本站记录。新记录需先保存后才能发送。','Load a saved record first. New records need to be saved before submitting.')}</p>:
        <AiTask initialMode={action.mode} initialSource={action.source} initialSection={location.section}
          binding={action.binding} editor={{before:action.before,apply:(target,suggestion)=>
            context.adopt(action.basis,action.editSequence,latest=>adoptAiDraft(latest,location,action.before,target,suggestion))}}/>}
      <div className="s412-ai-actions"><button type="button" className="media-button" onClick={close}>{t('关闭','Close')}</button></div>
    </FileDialog>}
  </div>;
}
