'use client';

import {AssetSlot,type AssetWorkspace} from './private-assets';
import {useId,useRef,useState,type ReactNode} from 'react';
import type {ContentLocale} from '../../lib/editor/draft';
import {
  editBothTranslations, editTranslation, newProject, removeRecord,
  type ProjectDraft, type ProjectMethodDraft, type ProjectText,
} from '../../lib/editor/records';
import {RecordField, RepeatableEditor} from './repeatable-editor';
import {ReviewField, useFieldFeedback} from './field-feedback';
import {editorLocales} from '../../lib/editor/bilingual-review';
import {FieldMatrix, PairedField, useAdaptivePair} from './paired-field';
import {SharedUrlField} from './shared-url-field';
import {useUiLocale} from './ui-locale';
import {ConfirmDraftDeletion} from './confirm-draft-deletion';

export type ProjectMethodPair = {id:string}&Record<ContentLocale, string>;

function swapMethods(methods: readonly ProjectMethodDraft[], first: string, second: string) {
  const left = methods.findIndex(method => method.clientId === first);
  const right = methods.findIndex(method => method.clientId === second);
  if (left < 0 || right < 0) return methods;
  const next = [...methods];
  next[left] = {...methods[right], position:left};
  next[right] = {...methods[left], position:right};
  return next;
}

function MethodFields({item, pair, change}: {
  item: string;
  pair: Partial<Record<ContentLocale, ProjectMethodDraft>>;
  change: (language:ContentLocale, id:string, value:string) => void;
}) {
  const {stacked,...adaptive} = useAdaptivePair(Boolean(pair.zh && pair.en));
  return <div className="editor-pair-values method-field" data-pair-layout={stacked || !pair.zh || !pair.en ? 'stacked' : 'paired'} {...adaptive}>
    {editorLocales.map(language => {
      const method = pair[language];
      return method && <RecordField key={language} label={language==='zh'?'中文':'English'} lang={language==='zh'?'zh-CN':'en'}
        value={method.value} maxLength={20_000} identity={{item,field:'method:'+language+':'+method.clientId}} language={language}
        onChange={value=>change(language,method.clientId,value)}/>;
    })}
  </div>;
}

function ProjectMethods({row, pairs, addPair, removePair, onChange}: {
  row: ProjectDraft;
  pairs: readonly ProjectMethodPair[];
  addPair: (pair: ProjectMethodPair) => void;
  removePair?: (id:string) => void;
  onChange: (row: ProjectDraft) => void;
}) {
  const {locale} = useUiLocale();
  const text = (zh: string, en: string) => locale === 'zh' ? zh : en;
  const heading = useId(), unpairedHeading = useId();
  const add = useRef<HTMLButtonElement>(null);
  const [selection,setSelection]=useState({zh:'',en:''});
  const {clientId:item,methods} = row;
  const zhFeedback = useFieldFeedback({item,field:'methods'}, 'zh');
  const enFeedback = useFieldFeedback({item,field:'methods'}, 'en');
  const linked = new Map(pairs.map(pair => [pair.zh,pair]));
  const paired = methods.zh.flatMap(zh => {
    const link=linked.get(zh.clientId);
    const en=methods.en.find(method=>method.clientId===link?.en);
    return en&&link?[{zh,en,id:link.id}]:[];
  });
  const unpaired = {
    zh: methods.zh.filter(method => !paired.some(pair => pair.zh === method)),
    en: methods.en.filter(method => !paired.some(pair => pair.en === method)),
  };
  function append() {
    const ids = {zh:'local-'+crypto.randomUUID(),en:'local-'+crypto.randomUUID()};
    addPair({id:crypto.randomUUID(),...ids});
    onChange({...row,methods:{
      zh:[...methods.zh,{clientId:ids.zh,position:methods.zh.length,value:''}],
      en:[...methods.en,{clientId:ids.en,position:methods.en.length,value:''}],
    }});
    requestAnimationFrame(()=>{
      add.current?.parentElement?.querySelector<HTMLTextAreaElement>(`[data-method-id="${CSS.escape(ids.zh)}"] textarea`)?.focus();
    });
  }
  function change(language:ContentLocale, id:string, value:string) {
    onChange({...row,methods:{...methods,[language]:methods[language].map(method=>method.clientId===id ? {...method,value} : method)}});
  }
  function actions(title:string,index:number,length:number, move:(offset:-1|1)=>void, remove:()=>void, oneLanguage=false) {
    return <div className="record-actions" role="group" aria-label={title}>
      <button type="button" className="dashboard-action dashboard-action-text" disabled={index===0} onClick={()=>move(-1)}>{text('上移','Move up')}</button>
      <button type="button" className="dashboard-action dashboard-action-text" disabled={index===length-1} onClick={()=>move(1)}>{text('下移','Move down')}</button>
      <ConfirmDraftDeletion method={oneLanguage} title={title} onConfirm={()=>{
        remove();
        requestAnimationFrame(()=>add.current?.focus({preventScroll:true}));
      }}/>
    </div>;
  }

  return <section className="project-methods" aria-labelledby={heading} data-field-modified={zhFeedback.modified||enFeedback.modified||undefined}>
    <h3 id={heading}>{text('项目方法','Project methods')}</h3>
    {[zhFeedback,enFeedback].map(feedback=>feedback.reminderId && feedback.acknowledge &&
      <ReviewField key={feedback.reminderId} id={feedback.reminderId} onConfirm={feedback.acknowledge}>{feedback.reminder}</ReviewField>)}
    <button type="button" className="record-add dashboard-action dashboard-action-text" ref={add} onClick={append}>{text('＋ 添加方法','＋ Add method')}</button>
    {!!paired.length && <p className="editor-note">{removePair?
      text('保存项目后可保存配对。解除配对后可单独调整或删除任一语种。','Save the project before saving its pairs. Unlink a pair to reorder or remove either language independently.'):
      text('中英文在本编辑页联动。重新打开时会显示各自保存的记录。','Both languages stay linked in this editor. Reopening shows the separately saved entries.')}</p>}
    {!!paired.length && <ol className="method-list">
      {paired.map((pair,index)=>{
        const title=pair[locale].value.trim() || pair.zh.value.trim() || pair.en.value.trim() || text('方法','Method')+' '+(index+1);
        return <li className="method-row method-pair" key={pair.zh.clientId} data-method-id={pair.zh.clientId}>
          <MethodFields item={item} pair={pair} change={change}/>
          {removePair&&<button type="button" className="dashboard-action dashboard-action-text"
            onClick={()=>removePair(pair.id)}>{text('解除配对','Unlink pair')}</button>}
          {actions(title,index,paired.length,offset=>{
            const adjacent=paired[index+offset];
            if (adjacent) onChange({...row,methods:{
              zh:swapMethods(methods.zh,pair.zh.clientId,adjacent.zh.clientId),
              en:swapMethods(methods.en,pair.en.clientId,adjacent.en.clientId),
            }});
          },()=>onChange({...row,methods:{
            zh:removeRecord(methods.zh,pair.zh.clientId),en:removeRecord(methods.en,pair.en.clientId),
          }}))}
        </li>;
      })}
    </ol>}
    {!!(unpaired.zh.length||unpaired.en.length) && <section aria-labelledby={unpairedHeading}>
      <h4 id={unpairedHeading}>{text('未配对的方法','Unpaired methods')}</h4>
      {removePair&&unpaired.zh.length>0&&unpaired.en.length>0&&<fieldset className="editor-fields">
        <legend>{text('配对已有方法','Pair existing methods')}</legend>
        {editorLocales.map(language=><label key={language}>
          {language==='zh'?text('中文方法','Chinese method'):text('英文方法','English method')}
          <select className="site-preview-control" value={selection[language]}
            onChange={event=>setSelection({...selection,[language]:event.target.value})}>
            <option value="">{text('请选择','Choose a method')}</option>
            {unpaired[language].map((method,index)=><option key={method.clientId} value={method.clientId}>
              {method.value.trim()||text('方法','Method')+' '+(index+1)}
            </option>)}
          </select>
        </label>)}
        <button type="button" className="dashboard-action dashboard-action-text"
          disabled={!editorLocales.every(language=>unpaired[language].some(row=>row.clientId===selection[language]))}
          onClick={()=>{addPair({id:crypto.randomUUID(),...selection});setSelection({zh:'',en:''});}}>
          {text('配对','Pair methods')}
        </button>
      </fieldset>}
      <div className="project-method-columns">{editorLocales.map(language=>unpaired[language].length>0 &&
        <ol className="method-list" key={language} aria-label={language==='zh'?text('中文方法','Chinese methods'):text('英文方法','English methods')}>
          {unpaired[language].map((method,index)=>{
            const title=method.value.trim() || text('方法','Method')+' '+(index+1);
            return <li className="record-header method-row" key={method.clientId} data-method-id={method.clientId} data-method-locale={language}>
              <MethodFields item={item} pair={{[language]:method}} change={change}/>
              {actions(title,index,unpaired[language].length,offset=>{
                const adjacent=unpaired[language][index+offset];
                if (adjacent) onChange({...row,methods:{...methods,[language]:swapMethods(methods[language],method.clientId,adjacent.clientId)}});
              },()=>onChange({...row,methods:{...methods,[language]:removeRecord(methods[language],method.clientId)}}),true)}
            </li>;
          })}
        </ol>)}</div>
    </section>}
    {!methods.zh.length && !methods.en.length && <p className="editor-note">{text('暂无方法。','No methods yet.')}</p>}
  </section>;
}

const alignedLinkFields = ['period', 'kaggleLabel'] as const;

export function ProjectsEditor({rows, contentLocale, onChange,assets,pairs,addPair,removePair,sharedLinkCopy}: {
  pairs: ReadonlyMap<string,readonly ProjectMethodPair[]>; addPair: (project:string,pair:ProjectMethodPair)=>void;
  removePair?: (id:string)=>void;
  sharedLinkCopy: ReactNode;
  assets?:AssetWorkspace;rows: readonly ProjectDraft[]; contentLocale: ContentLocale; onChange: (rows: readonly ProjectDraft[]) => void;
}) {
  const {locale} = useUiLocale();
  const text = (zh: string, en: string) => locale === 'zh' ? zh : en;
  return <RepeatableEditor rows={rows} onChange={onChange} create={newProject}
    caption={row => (row.translations[contentLocale]?.title?.trim() || text('项目经历', 'Project'))}
    addLabel={text('＋ 添加项目', '＋ Add project')}
    emptyLabel={text('暂无项目。', 'No projects yet.')}
    fields={(row, update) => {
      function change(language: ContentLocale, key: keyof ProjectText, value: string) {
        update({...row, translations: editTranslation(row.translations, language, {[key]: value})});
      }
      const field = (key: keyof ProjectText, label: string, multiline = false) => <PairedField
        identity={{item: row.clientId, field: key}} label={label} value={language => row.translations[language]?.[key] ?? ''} multiline={multiline} long={multiline}
        onChange={(language, value) => change(language, key, value)}/>;
      return <>
        <div className="editor-fields record-field-grid">
          <FieldMatrix aligned={alignedLinkFields}>
            {field('title', text('项目名称', 'Project name'))}
            {field('subtitle', text('副标题', 'Subtitle'))}
            {field('period', text('时间范围', 'Period'))}
            <SharedUrlField identity={{item:row.clientId,field:'href'}} label={text('项目链接','Project URL')}
              zh={row.translations.zh?.href} en={row.translations.en?.href} matrix
              onChange={href=>update({...row,translations:editBothTranslations(row.translations,{href})})}/>
            {row.clientId===rows[0]?.clientId&&sharedLinkCopy}
          </FieldMatrix>
        </div>
        {field('description', text('项目描述', 'Project description'), true)}
        {assets&&row.clientId.startsWith('local-')&&<AssetSlot workspace={assets} slot={'project:'+row.clientId.slice(6)}/>}
        <ProjectMethods row={row} pairs={pairs.get(row.clientId)??[]} addPair={pair=>addPair(row.clientId,pair)}
          removePair={removePair} onChange={update}/>
      </>;
    }}/>
}
