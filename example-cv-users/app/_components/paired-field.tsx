'use client';

import {createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode} from 'react';
import {editorLocales, type FieldKey} from '../../lib/editor/bilingual-review';
import type {ContentLocale} from '../../lib/editor/draft';
import {RecordField} from './repeatable-editor';
import {AiEditorContext,EditorAiActions} from './ai-editor';
import {TranslationSuggestion,useInlineTranslation} from './inline-translation';
import {useUiLocale} from './ui-locale';
import {translationField,type TranslationSection} from '../../lib/ai/translation-fields';

const localeNames = {zh: '中文', en: 'English'} as const;
const controlLanguage = {zh: 'zh-CN', en: 'en'} as const;
const MatrixContext = createContext<boolean | readonly string[] | undefined>(undefined);

export function FieldMatrix({children, aligned = false}: {children: ReactNode; aligned?: boolean | readonly string[]}) {
  return <MatrixContext.Provider value={aligned}>
    <div className="editor-field-matrix" data-aligned={aligned === true || undefined}>{children}</div>
  </MatrixContext.Provider>;
}

export function useAdaptivePair(enabled: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const ruler = useRef<CanvasRenderingContext2D | null>(null);
  const composing = useRef(false);
  const [stacked, setStacked] = useState(false);

  const measure = useCallback(() => {
    const row = ref.current;
    if (!enabled || !row?.clientWidth || composing.current) return;
    ruler.current ??= document.createElement('canvas').getContext('2d');
    const context = ruler.current;
    if (!context) return;
    const half = (row.clientWidth - (parseFloat(getComputedStyle(row).columnGap) || 0)) / 2;
    let needed = 0;
    for (const field of row.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input,textarea')) {
      const css = getComputedStyle(field);
      context.font = `${css.fontStyle} ${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
      const displayed = field.value || field.placeholder;
      const width = context.measureText(displayed).width;
      const reserved = [css.paddingInlineStart, css.paddingInlineEnd, css.borderInlineStartWidth, css.borderInlineEndWidth]
        .reduce((sum, part) => sum + (parseFloat(part) || 0), 0);
      needed = Math.max(needed, width + reserved + 6);
    }
    // The half-column width remains the reference in both layouts. A small
    // return margin prevents oscillation at fractional zoom and resize edges.
    setStacked(previous => needed > half - (previous ? 10 : 0));
  }, [enabled]);

  useLayoutEffect(measure);
  useLayoutEffect(() => {
    if (!enabled || !ref.current) return;
    const observer = new ResizeObserver(measure);
    observer.observe(ref.current);
    document.fonts.addEventListener('loadingdone', measure);
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener('loadingdone', measure);
    };
  }, [enabled, measure]);

  return {ref, stacked: enabled && stacked,
    onCompositionStartCapture: () => { composing.current = true; },
    onCompositionEndCapture: () => { composing.current = false; queueMicrotask(measure); }};
}

export function PairedField({label, identity, value, onChange, multiline = false, long = false, hideLegend = false, compact = false, section: sectionOverride, type, maxLength, error, count, disabled}: {
  label: string; identity: FieldKey; value: (locale: ContentLocale) => string; onChange: (locale: ContentLocale, value: string) => void;
  multiline?: boolean; disabled?: boolean; long?: boolean; hideLegend?: boolean; compact?: boolean; section?: TranslationSection; type?: 'text' | 'url'; maxLength?: number;
  error?: (value: string) => string | undefined; count?: (value: string) => string;
}) {
  const {locale}=useUiLocale();
  const editor=useContext(AiEditorContext);
  const section=sectionOverride??editor?.module;
  const group=identity.item?.split(':',1)[0];
  const field=section==='introduction'?'description':section==='contact'&&(group==='focus'||group==='status')?group+'.'+identity.field:identity.field;
  const eligible=type!=='url'&&!!translationField(section,field);
  const inline=useInlineTranslation(eligible?section:undefined,identity.item,field,{zh:value('zh'),en:value('en')},Boolean(disabled));
  const location=eligible&&section?{section,item:identity.item,field}:undefined;
  const menu=location?<EditorAiActions location={location} label={label}/>:null;
  const matrixMode = useContext(MatrixContext);
  const matrix = matrixMode !== undefined && !multiline && type !== 'url';
  const aligned = matrixMode === true || (typeof matrixMode === 'object' && matrixMode.includes(identity.field));
  const {stacked, ...adaptive} = useAdaptivePair(!aligned && !multiline && type !== 'url');
  const layout = stacked || multiline || type === 'url' ? 'stacked' : matrix ? 'matrix' : 'paired';
  const controls = <div className="editor-pair-values" data-pair-layout={layout} {...adaptive}>
    {editorLocales.map(language => {
      const current = value(language);
      return <RecordField key={language} label={localeNames[language]} accessibleLabel={label + ' · ' + localeNames[language]}
        lang={controlLanguage[language]} value={current} identity={identity} language={language}
        labelAction={!matrix&&language==='zh'&&hideLegend?menu:undefined}
        onChange={next=>{onChange(language,next);if(current!==next)inline.edited(language,next);}}
        inlineTranslation={eligible?{
          ghost:inline.suggestion?.source!==language&&!current?inline.suggestion?.text:undefined,
          keyDown:event=>inline.key(event,language),start:()=>inline.start(language),end:next=>inline.end(language,next),
          actions:inline.suggestion&&inline.suggestion.source!==language?<TranslationSuggestion control={inline} language={language}/>:undefined,
        }:undefined} multiline={multiline} long={long} compact={compact} type={type} maxLength={maxLength}
        error={error?.(current)} count={count?.(current)} matrix={matrix} reviewBelow/>;
    })}
  </div>;

  if (matrix) {
    return <div className="editor-pair editor-matrix-row" data-field={identity.field} data-matrix-paired={!stacked || undefined}
      data-aligned-row={aligned && matrixMode !== true || undefined}>
      {!stacked && <div className="editor-matrix-headings" aria-hidden="true">
        <span lang="zh-CN">中文</span><span lang="en">English</span>
      </div>}
      <span className="editor-matrix-label"><span aria-hidden="true">{label}</span>{menu}</span>
      {controls}
      {inline.problem&&<p role="status">{locale==='zh'?'字段已变化，请重新检查译文。':'The field changed. Review a new translation.'}</p>}
    </div>;
  }
  return <fieldset className="editor-pair" data-field={identity.field} disabled={disabled}>
    <legend className={hideLegend ? 'dashboard-visually-hidden' : undefined}>{label}{!hideLegend&&menu}</legend>
    {controls}
    {inline.problem&&<p role="status">{locale==='zh'?'字段已变化，请重新检查译文。':'The field changed. Review a new translation.'}</p>}
  </fieldset>;
}
