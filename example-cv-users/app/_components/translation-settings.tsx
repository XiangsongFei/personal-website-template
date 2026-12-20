'use client';

import {useEffect,useId,useRef,useState,useSyncExternalStore} from 'react';
import {readTranslation,setTranslation,subscribeTranslation} from '../../lib/ai/translation-preference';
import {useUiLocale} from './ui-locale';
import {useAiBrowserScope} from './ai-browser-scope';
import {acceptAiNotice,chooseSmartTranslation} from '../../lib/ai/browser-preferences';
import {useAiMode,useWorkspaceScope} from './workspace-draft';
import './ai-workspace.css';

export function TranslationSettings({placement='assistant'}:{placement?:'assistant'|'editor'}={}){
  const scope=useWorkspaceScope(),mode=useAiMode(),{locale}=useUiLocale();
  const text=(zh:string,en:string)=>locale==='zh'?zh:en;
  const info=useId();
  const [confirming,setConfirming]=useState(false);
  const toggle=useRef<HTMLButtonElement>(null), cancel=useRef<HTMLButtonElement>(null);
  const {account,acknowledged,automatic}=useAiBrowserScope();
  const sessionEnabled=useSyncExternalStore(subscribeTranslation,()=>readTranslation(scope),()=>false);
  const enabled=mode==='owner'?automatic:sessionEnabled;
  useEffect(()=>{
    const panel=toggle.current?.closest('[popover]');
    function reset(event:Event) {
      if ((event as ToggleEvent).newState==='closed') setConfirming(false);
    }
    panel?.addEventListener('beforetoggle',reset);
    return ()=>panel?.removeEventListener('beforetoggle',reset);
  },[scope,mode]);
  useEffect(()=>{if(enabled)setConfirming(false);},[enabled]);
  useEffect(()=>{if(confirming&&!enabled)cancel.current?.focus();},[confirming,enabled]);
  if(!scope||mode==='closed')return null;
  function close() {
    setConfirming(false);
    toggle.current?.focus();
  }
  return <section className="translation-settings" data-placement={placement}
    aria-label={placement==='editor'?text('编辑器智能翻译','Editor smart translation'):text('AI 设置','AI settings')}>
    <div>
      <strong>{text('智能翻译','Smart translation')}</strong>
      <p id={info}>{placement==='editor'?text('输入后显示灰色译文，在目标框按 Tab 采纳。','Gray suggestions appear as you type. Press Tab in the target field to accept.'):mode==='owner'?text('在当前浏览器记住此账号的智能翻译选择。','Remember this account’s smart translation choice in this browser.'):text('在双语字段内显示建议，仅在当前浏览器会话有效。','Show suggestions in bilingual fields for this browser session.')}</p>
    </div>
    <button ref={toggle} className="translation-switch" type="button" role="switch" aria-checked={enabled} aria-describedby={info}
      aria-label={text('智能翻译','Smart translation')} onClick={()=>{
        if(enabled){setConfirming(false);if(mode==='owner')chooseSmartTranslation(account,false);else setTranslation(scope,false);}
        else setConfirming(true);
      }}><span aria-hidden="true"/></button>
    {confirming&&!enabled&&<div className="translation-confirm" role="group" aria-label={text('开启智能翻译','Enable smart translation')}>
      <p>{mode==='example'?text('合成示例只匹配固定示例文字，个人内容不会发送。','Synthetic suggestions use fixed examples. Personal text is never sent.'):
        mode==='owner'?text('开启后，正在编辑的双语字段会发送给 OpenAI，并计入使用额度。','When enabled, edited bilingual fields are sent to OpenAI and count toward your quota.'):
        text('合成验收会发送所编辑的双语字段。正式开放时，所选文本会由 AI 处理并消耗额度。','Synthetic testing sends the edited bilingual field. When enabled for real use, selected text is sent to AI and uses quota.')}</p>
      {mode==='owner'&&!acknowledged&&<p>{text('请只提交选定内容和已核实事实，不要提交敏感资料。建议不会自动保存或发布。','Submit only selected content and verified facts. Do not include sensitive information. Suggestions do not save or publish automatically.')}</p>}
      <p>{text('只有确认采用才更新未保存草稿。你可随时关闭。','Only applying a suggestion updates the unsaved draft. You can turn this off at any time.')}</p>
      <div className="s412-ai-actions">
        <button ref={cancel} type="button" className="media-button" onClick={close}>{text('取消','Cancel')}</button>
        <button type="button" className="media-button media-button-primary" disabled={mode==='owner'&&!account} onClick={()=>{
          if(mode==='owner'){if(!acknowledged)acceptAiNotice(account);chooseSmartTranslation(account,true);}
          else setTranslation(scope,true);
          close();
        }}>{mode==='owner'&&!acknowledged?text('我已知悉并开启','I understand; enable'):text('开启','Enable')}</button>
      </div>
    </div>}
  </section>;
}
