'use client';

import {useId,useSyncExternalStore} from 'react';
import {readTranslation,setTranslation,subscribeTranslation} from '../../lib/ai/translation-preference';
import {FileDialog,useFileDialog} from './local-file-dialog';
import {useUiLocale} from './ui-locale';
import {useAiMode,useWorkspaceScope} from './workspace-draft';

export function TranslationSettings(){
  const scope=useWorkspaceScope(),mode=useAiMode(),{locale}=useUiLocale(),dialog=useFileDialog();
  const text=(zh:string,en:string)=>locale==='zh'?zh:en;
  const info=useId();
  const enabled=useSyncExternalStore(subscribeTranslation,()=>readTranslation(scope),()=>false);
  if(!scope||mode==='closed')return null;
  return <section className="translation-settings" aria-label={text('AI 设置','AI settings')}>
    <div>
      <strong>{text('智能翻译','Smart translation')}</strong>
      <p id={info}>{text('在双语字段内显示建议，仅在当前浏览器会话有效。','Show suggestions in bilingual fields for this browser session.')}</p>
    </div>
    <button className="translation-switch" type="button" role="switch" aria-checked={enabled} aria-describedby={info}
      aria-label={text('智能翻译','Smart translation')} onClick={event=>{
        if(enabled)setTranslation(scope,false);
        else dialog.show(event);
      }}><span aria-hidden="true"/></button>
    {dialog.open&&<FileDialog title={text('开启智能翻译','Enable smart translation')} close={dialog.close} className="s412-ai-dialog">
      <p>{mode==='example'?text('合成示例只匹配固定示例文字，个人内容不会发送。','Synthetic suggestions use fixed examples. Personal text is never sent.'):
        text('合成验收会发送所编辑的双语字段。正式开放时，所选文本会由 AI 处理并消耗额度。','Synthetic testing sends the edited bilingual field. When enabled for real use, selected text is sent to AI and uses quota.')}</p>
      <p>{text('只有确认采用才更新未保存草稿。你可随时关闭。','Only applying a suggestion updates the unsaved draft. You can turn this off at any time.')}</p>
      <div className="s412-ai-actions">
        <button type="button" className="media-button" data-dialog-focus onClick={dialog.close}>{text('取消','Cancel')}</button>
        <button type="button" className="media-button media-button-primary" onClick={()=>{setTranslation(scope,true);dialog.close();}}>{text('开启','Enable')}</button>
      </div>
    </FileDialog>}
  </section>;
}
