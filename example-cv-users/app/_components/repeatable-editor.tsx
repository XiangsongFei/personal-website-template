'use client';

import {Fragment,useId, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode, type SelectHTMLAttributes} from 'react';
import {type FieldKey} from '../../lib/editor/bilingual-review';
import {type ContentLocale} from '../../lib/editor/draft';
import {ReviewField, useFieldFeedback} from './field-feedback';
import {moveRecord, removeRecord, type OrderedDraftRecord} from '../../lib/editor/records';
import {useUiLocale} from './ui-locale';
import {DashboardIcon} from './dashboard';
import {ConfirmDraftDeletion} from './confirm-draft-deletion';
import {MediaMenu} from './media-menu';

function singleLine(value: string) {
  return value.replace(/[\r\n]+/g, ' ');
}

export function RecordField({label, accessibleLabel, value, onChange, multiline = false, long = false, maxLength,
  type = 'text', error, hint, count, describedBy, lang, identity, language = 'shared', matrix = false, compact = false, sharedRow = false, reviewBelow = false, sharedTranslations = false, inlineTranslation, labelAction}: {
  label: string; accessibleLabel?: string; value: string; onChange: (value: string) => void;
  multiline?: boolean; long?: boolean; maxLength?: number; type?: 'text' | 'url' | 'email';
  error?: string; hint?: string; count?: string; describedBy?: string; lang?: string; identity?: FieldKey; language?: ContentLocale | 'shared';
  matrix?: boolean; compact?: boolean; sharedRow?: boolean; reviewBelow?: boolean; sharedTranslations?:boolean;
  labelAction?:ReactNode;
  inlineTranslation?:{ghost?:string;keyDown:(event:KeyboardEvent<HTMLInputElement|HTMLTextAreaElement>)=>void;
    start:()=>void;end:(value:string)=>void;actions?:ReactNode};
}) {
  const id = useId();
  const foldedEmailPaste = useRef(false);
  const feedbackId = id + '-feedback';
  const feedback = useFieldFeedback(identity, language, sharedTranslations);
  const descriptions = [error || hint || count ? feedbackId : undefined, feedback.reminderId, describedBy].filter(Boolean);
  const limit = maxLength ?? (multiline ? 20_000 : 500);
  const placeholder = inlineTranslation?.ghost ?? feedback.placeholder;
  const props = {
    id, value, lang, 'aria-label': accessibleLabel, maxLength: limit, placeholder,
    'data-translation-ghost':inlineTranslation?.ghost?true:undefined,
    onCompositionStart:inlineTranslation?.start,
    onCompositionEnd:inlineTranslation?((event:React.CompositionEvent<HTMLInputElement|HTMLTextAreaElement>)=>inlineTranslation.end(event.currentTarget.value)):undefined,
    'data-edit-field': identity && (language === 'shared' ? 'shared:' : '') + identity.field,
    'data-edit-item': identity?.item, 'data-edit-locale': language,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': descriptions.length ? descriptions.join(' ') : undefined,
  };
  const review = feedback.reminderId && feedback.acknowledge &&
    <ReviewField id={feedback.reminderId} onConfirm={feedback.acknowledge}>{feedback.reminder}</ReviewField>;

  function pasteSingleLine(event: ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    foldedEmailPaste.current = false;
    const pasted = event.clipboardData.getData('text');
    const input = event.currentTarget;
    const normalized = input instanceof HTMLInputElement
      ? pasted.trim().replace(/[\r\n]/g, '')
      : singleLine(pasted);
    if (normalized === pasted) return;
    const {selectionStart, selectionEnd} = input;
    if (selectionStart === null || selectionEnd === null) {
      const selection = document.activeElement === input ? document.getSelection() : null;
      const selected = selection?.toString() ?? '';
      const selectedLength = input.value.includes(selected) ? selected.length : 0;
      const room = limit - input.value.length;
      if (!input.value || selection?.type === 'Caret' || selectedLength > 0 || normalized.length <= room) {
        const remaining = Math.max(0, room + selectedLength);
        const data = normalized.slice(0, remaining);
        if (!data || document.execCommand?.('insertText', false, data)) {
          event.preventDefault();
          return;
        }
      }
      // Native paste preserves the selection and enforces maxlength when the range is hidden.
      foldedEmailPaste.current = !/\s/.test(normalized) && !/\s/.test(input.value);
      return;
    }
    event.preventDefault();
    const remaining = limit - input.value.length + selectionEnd - selectionStart;
    const data = normalized.slice(0, Math.max(0, remaining));
    if (!data) return;
    // Use the browser's editing command to preserve selection, input events and undo history.
    if (!document.execCommand?.('insertText', false, data)) {
      input.setRangeText(data, selectionStart, selectionEnd, 'end');
      input.dispatchEvent(new Event('input', {bubbles: true}));
    }
  }

  const addressMode = type !== 'text' ? type : undefined;
  const kind = multiline ? long ? 'long' : 'multiline' : addressMode ? 'address' : compact ? 'short' : 'growing';
  const InputWrap=inlineTranslation?'div':Fragment;
  const reviewAfterControl = matrix || sharedRow || Boolean(addressMode) || reviewBelow;
  return <div className={multiline ? 'editor-field record-description' : 'editor-field'} data-text-kind={kind}
    data-shared-row={sharedRow || undefined} data-matrix-control={matrix || undefined}
    data-address={addressMode} data-field={identity?.field} data-field-modified={feedback.modified || undefined}>
    <div className="editor-field-label"><label htmlFor={id}>{label}</label>{labelAction}
      {!reviewAfterControl && review}
    </div>
    <InputWrap {...(inlineTranslation?{className:'editor-input-wrap', 'data-suggestion':Boolean(inlineTranslation.actions)||undefined}:{})}>
    {!multiline && (compact || addressMode) ? <input {...props} onKeyDown={inlineTranslation?.keyDown} type={type} autoComplete="off" autoCapitalize={addressMode ? 'none' : undefined}
      spellCheck={addressMode ? false : undefined} onPaste={addressMode ? pasteSingleLine : undefined}
      onChange={event => {
        const value = event.currentTarget.value;
        const normalize = foldedEmailPaste.current && (event.nativeEvent as InputEvent).inputType === 'insertFromPaste';
        foldedEmailPaste.current = false;
        onChange((normalize ? value.replace(/\s/g, '') : value).slice(0, limit));
      }}/> :
      <div className="editor-grow" data-value={value || placeholder}>
        <textarea {...props} rows={1} aria-multiline={multiline} autoComplete="off"
          onPaste={multiline ? undefined : pasteSingleLine}
          onKeyDown={event => {
            inlineTranslation?.keyDown(event);
            if (!multiline && event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) event.preventDefault();
          }}
          onChange={event => {
            const control = event.currentTarget;
            const next = multiline ? control.value : singleLine(control.value);
            if (next !== control.value) {
              const start = singleLine(control.value.slice(0, control.selectionStart)).length;
              const end = singleLine(control.value.slice(0, control.selectionEnd)).length;
              control.value = next;
              control.setSelectionRange(start, end);
            }
            onChange(next);
          }}/>
      </div>}
    {inlineTranslation?.actions}
    </InputWrap>
    {reviewAfterControl && review}
    {(error || hint || count) && <p id={feedbackId} className={count && !error ? 'editor-note editor-character-count' : 'editor-note'}
      role={error ? 'status' : undefined}>{error || hint || count}</p>}
  </div>;
}

export function RecordSelect({label, identity, ...props}: {
  id: string; label: string; identity: FieldKey;
} & Pick<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange' | 'children'>) {
  const feedback = useFieldFeedback(identity, 'shared');
  return <div className="editor-field" data-text-kind="short" data-shared-row data-field-modified={feedback.modified || undefined}>
    <div className="editor-field-label"><label htmlFor={props.id}>{label}</label></div>
    <select {...props} data-edit-field={'shared:' + identity.field} data-edit-item={identity.item} data-edit-locale="shared"/>
  </div>;
}

export function RecordChoice({id,label,identity,value,options,onChange}:{
  id:string;label:string;identity:FieldKey;value:string;
  options:readonly (readonly [string,string])[];onChange:(value:string)=>void;
}) {
  const feedback = useFieldFeedback(identity, 'shared');
  const selected = options.find(([key])=>key===value)?.[1] ?? label;
  return <div className="editor-field editor-record-choice" data-text-kind="short" data-shared-row data-field-modified={feedback.modified || undefined}>
    <div className="editor-field-label"><label htmlFor={id}>{label}</label></div>
    <MediaMenu label={selected} accessibleLabel={label+' · '+selected}
      triggerAttributes={{id,'data-edit-field':'shared:'+identity.field,'data-edit-item':identity.item,'data-edit-locale':'shared'}}>
      {options.map(([key,option])=><button key={key} type="button" className="media-button" data-record-option={key} aria-pressed={key===value}
        onClick={()=>onChange(key)}>{option}</button>)}
    </MediaMenu>
  </div>;
}

export function RepeatableEditor<T extends OrderedDraftRecord>({rows, onChange, create, caption, addLabel, emptyLabel, fields}: {
  rows: readonly T[];
  onChange: (rows: readonly T[]) => void;
  create: (clientId: string, position: number) => T;
  caption: (row: T) => string;
  addLabel: string;
  emptyLabel: string;
  fields: (row: T, update: (next: T) => void) => ReactNode;
}) {
  const {locale} = useUiLocale();
  const text = (zh: string, en: string) => locale === 'zh' ? zh : en;
  const [expanded, setExpanded] = useState<string>();
  const add = useRef<HTMLButtonElement>(null);
  const listId = useId();

  function append() {
    const row = create('local-' + crypto.randomUUID(), rows.length);
    onChange([...rows, row]);
    setExpanded(row.clientId);
  }

  return <div className="editor-records">
    <button type="button" className="record-add dashboard-action dashboard-action-text" ref={add} onClick={append}>{addLabel}</button>
    {rows.length === 0 && <p className="editor-note">{emptyLabel}</p>}
    {rows.length > 0 && <ol className="record-list">
      {rows.map((row, index) => {
        const open = row.clientId === expanded;
        const title = caption(row);
        const panelId = listId + '-' + row.clientId;
        return <li key={row.clientId} data-entry-id={row.clientId} data-position={row.position}>
          <div className="record-header">
            <button type="button" className="record-title dashboard-action dashboard-action-text" id={panelId + '-toggle'} aria-expanded={open} aria-controls={panelId} onClick={() => setExpanded(open ? undefined : row.clientId)}><DashboardIcon kind="chevron-right"/><span className="record-sequence" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span><span>{title}</span></button>
            <div className="record-actions" role="group" aria-label={text('记录操作', 'Entry actions')}>
              <button type="button" className="dashboard-action dashboard-action-text" disabled={index === 0} onClick={() => onChange(moveRecord(rows, row.clientId, -1))}>{text('上移', 'Move up')}</button>
              <button type="button" className="dashboard-action dashboard-action-text" disabled={index === rows.length - 1} onClick={() => onChange(moveRecord(rows, row.clientId, 1))}>{text('下移', 'Move down')}</button>
              <ConfirmDraftDeletion title={title} onConfirm={() => {
                const adjacent = rows[index+1] ?? rows[index-1];
                onChange(removeRecord(rows, row.clientId));
                if (open) setExpanded(undefined);
                requestAnimationFrame(()=>{
                  const root = add.current?.parentElement;
                  const next = adjacent && root?.querySelector<HTMLButtonElement>(
                    `[data-entry-id="${CSS.escape(adjacent.clientId)}"] .record-title`);
                  (next || add.current)?.focus({preventScroll:true});
                });
              }}/>
            </div>
          </div>
          <div className="record-fields" id={panelId} hidden={!open}>
            {open && fields(row, next => onChange(rows.map(item => item.clientId === row.clientId ? next : item)))}
          </div>
        </li>;
      })}
    </ol>}
  </div>;
}
