'use client';

import {createContext, useContext, type ReactNode} from 'react';
import {editorLocales, type FieldKey} from '../../lib/editor/bilingual-review';
import type {ContentLocale} from '../../lib/editor/draft';
import {EditorAiActions as DisabledAiActions, RecordField} from './repeatable-editor';
import {EditorAiActions} from './ai-editor';
import {TranslationSuggestion,useInlineTranslation} from './inline-translation';
import {useUiLocale} from './ui-locale';
import type {AiSection} from '../../lib/ai/contract';

const localeNames = {zh: '中文', en: 'English'} as const;
const controlLanguage = {zh: 'zh-CN', en: 'en'} as const;
const MatrixContext = createContext(false);

export function FieldMatrix({children}: {children: ReactNode}) {
  return <MatrixContext.Provider value={true}>
    <div className="editor-field-matrix">
      <div className="editor-matrix-headings" aria-hidden="true">
        <span lang="zh-CN">中文</span><span lang="en">English</span>
      </div>
      {children}
    </div>
  </MatrixContext.Provider>;
}

export function PairedField({label, identity, value, onChange, multiline = false, long = false, hideLegend = false, compact = false, ai, inlineTitle = false, type, maxLength, error, count, disabled}: {
  label: string; identity: FieldKey; value: (locale: ContentLocale) => string; onChange: (locale: ContentLocale, value: string) => void;
  multiline?: boolean; disabled?: boolean; long?: boolean; hideLegend?: boolean; compact?: boolean; ai?: AiSection|boolean; inlineTitle?: boolean; type?: 'text' | 'url'; maxLength?: number;
  error?: (value: string) => string | undefined; count?: (value: string) => string;
}) {
  const {locale}=useUiLocale();
  const inline=useInlineTranslation(inlineTitle?'projects':typeof ai==='string'?ai:undefined,identity.item,
    inlineTitle?'title':'description',{zh:value('zh'),en:value('en')},Boolean(disabled));
  const matrix = useContext(MatrixContext) && !multiline && type !== 'url';
  const layout = matrix ? 'matrix' : multiline || type === 'url' ? 'stacked' : 'paired';
  const controls = <div className="editor-pair-values" data-pair-layout={layout}>
    {editorLocales.map(language => {
      const current = value(language);
      return <RecordField key={language} label={localeNames[language]} accessibleLabel={label + ' · ' + localeNames[language]}
        lang={controlLanguage[language]} value={current} identity={identity} language={language}
        onChange={next=>{onChange(language,next);if(current!==next)inline.edited(language,next);}}
        inlineTranslation={typeof ai==='string'||inlineTitle?{
          ghost:inline.suggestion?.source!==language&&!current?inline.suggestion?.text:undefined,
          keyDown:event=>inline.key(event,language),start:()=>inline.start(language),end:next=>inline.end(language,next),
          actions:<TranslationSuggestion control={inline} language={language}/>,
        }:undefined} multiline={multiline} long={long} compact={compact} type={type} maxLength={maxLength}
        error={error?.(current)} count={count?.(current)} matrix={matrix}/>;
    })}
  </div>;

  if (matrix) {
    return <div className="editor-pair editor-matrix-row" data-field={identity.field}>
      <span className="editor-matrix-label" aria-hidden="true">{label}</span>
      {controls}
      {inline.problem&&<p role="status">{locale==='zh'?'字段已变化，请重新检查译文。':'The field changed. Review a new translation.'}</p>}
    </div>;
  }
  return <fieldset className="editor-pair" data-field={identity.field} disabled={disabled}>
    <legend className={hideLegend ? 'dashboard-visually-hidden' : undefined}>{label}</legend>
    {controls}
    {inline.problem&&<p role="status">{locale==='zh'?'字段已变化，请重新检查译文。':'The field changed. Review a new translation.'}</p>}
    {ai===true?<DisabledAiActions/>:ai&&<EditorAiActions location={{section:ai,item:identity.item}} label={label}/>}
  </fieldset>;
}
