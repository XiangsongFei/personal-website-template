'use client';

import {useId,type ReactNode} from 'react';
import {contactStatusLabels, newFocus, newStatus, type ContactDraft, type ContactStatusType, type FocusDraft} from '../../lib/editor/contact';
import type {ContentLocale} from '../../lib/editor/draft';
import {editTranslation} from '../../lib/editor/records';
import {RecordChoice, RepeatableEditor} from './repeatable-editor';
import {PreviewIcon} from './preview-icons';
import {FieldMatrix, PairedField} from './paired-field';
import {useUiLocale} from './ui-locale';

export function ContactEditor({draft, contentLocale, onChange, disabled, focusHeading, statusHeading, profileActions}: {
  draft: ContactDraft; contentLocale: ContentLocale; onChange: (next: ContactDraft) => void;
  disabled?:boolean; focusHeading:ReactNode; statusHeading:ReactNode; profileActions:ReactNode;
}) {
  const {locale} = useUiLocale();
  const text = (zh: string, en: string) => locale === 'zh' ? zh : en;
  const statusFieldPrefix = useId();
  const caption = (row: FocusDraft, fallback: string) =>
    row.translations[contentLocale]?.title?.trim() || fallback;

  function itemFields<T extends FocusDraft>(item: string, row: T, update: (next: T) => void, titleLabel: string) {
    return <>
      <FieldMatrix><PairedField identity={{item, field: 'title'}} label={titleLabel} value={language => row.translations[language]?.title ?? ''}
        onChange={(language, title) => update({...row, translations: editTranslation(row.translations, language, {title})})}/></FieldMatrix>
      <PairedField identity={{item, field: 'detail'}} label={text('详情', 'Details')} value={language => row.translations[language]?.detail ?? ''} multiline
        onChange={(language, detail) => update({...row, translations: editTranslation(row.translations, language, {detail})})}/>
    </>;
  }

  return <div className="editor-contact">
    <section aria-labelledby="editor-contact-text">
      <h3 id="editor-contact-text">{text('联系栏目', 'Contact text')}</h3>
      <fieldset className="editor-owned-controls contact-field-stack" disabled={disabled}>
        <FieldMatrix><PairedField identity={{field: 'contactLabel'}} label={text('联系栏目标题', 'Contact section title')} value={language => draft.translations[language]?.contactLabel ?? ''}
          onChange={(language, contactLabel) => onChange({...draft, translations: editTranslation(draft.translations, language, {contactLabel})})}/></FieldMatrix>
        <PairedField identity={{field: 'availability'}} label={text('可联系状态', 'Availability')} value={language => draft.translations[language]?.availability ?? ''} multiline
          onChange={(language, availability) => onChange({...draft, translations: editTranslation(draft.translations, language, {availability})})}/>
      </fieldset>
    </section>
    <section aria-labelledby="editor-contact-focus">
      <h3 id="editor-contact-focus">{text('职业关注方向', 'Career interests')}</h3>
      {focusHeading}
      <fieldset className="editor-owned-controls" disabled={disabled}>
      <RepeatableEditor rows={draft.focus} onChange={focus => onChange({...draft, focus})} create={newFocus}
        caption={row => caption(row, text('关注方向', 'Focus item'))}
        addLabel={text('＋ 添加关注方向', '＋ Add focus item')} emptyLabel={text('暂无关注方向。', 'No focus items yet.')}
        fields={(row, update) => itemFields('focus:' + row.clientId, row, update, text('关注方向标题', 'Focus title'))}/>
      </fieldset>
    </section>
    <section aria-labelledby="editor-contact-status">
      <h3 id="editor-contact-status">{text('当前状态', 'Current status')}</h3>
      {statusHeading}
      <fieldset className="editor-owned-controls" disabled={disabled}>
      <RepeatableEditor rows={draft.status} onChange={status => onChange({...draft, status})} create={newStatus}
        caption={row => caption(row, contactStatusLabels[row.statusType][locale])}
        addLabel={text('＋ 添加状态', '＋ Add status')} emptyLabel={text('暂无状态。', 'No status items yet.')}
        fields={(row, update) => {
          const fieldId = statusFieldPrefix + '-' + row.clientId;
          return <>
            <div className="contact-status-type"><RecordChoice label={text('状态图标', 'Status icon')} identity={{item: 'status:' + row.clientId, field: 'statusType'}}
              id={fieldId} value={row.statusType} options={(Object.keys(contactStatusLabels) as ContactStatusType[]).map(type =>
                [type,contactStatusLabels[type][locale],<PreviewIcon key={type} kind={type}/>])}
              onChange={statusType=>{if(Object.hasOwn(contactStatusLabels,statusType)) update({...row,statusType:statusType as ContactStatusType});}}/></div>
            {itemFields('status:' + row.clientId, row, update, text('状态标题', 'Status title'))}
          </>;
        }}/>
      </fieldset>
    </section>
    {profileActions}
  </div>;
}
