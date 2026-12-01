'use client';

import {createContext, useContext, useId, type ReactNode} from 'react';
import {bilingualFieldKey, fieldModified, type EditorFields, type FieldKey, type Reviews} from '../../lib/editor/bilingual-review';
import type {ContentLocale} from '../../lib/editor/draft';
import {useUiLocale} from './ui-locale';

type FeedbackContext = {
  baseline: EditorFields;
  current: EditorFields;
  reviews: Reviews;
  acknowledge: (field: FieldKey) => void;
  placeholder: (field: FieldKey, language: ContentLocale | 'shared') => string | undefined;
};
export const FieldFeedbackContext = createContext<FeedbackContext | null>(null);

export function useFieldFeedback(field: FieldKey | undefined, language: ContentLocale | 'shared', sharedTranslations=false) {
  const state = useContext(FieldFeedbackContext);
  const {locale} = useUiLocale();
  const id = useId();
  if (!state || !field) return {modified: false};

  const review = state.reviews.get(bilingualFieldKey(field));
  const modified = sharedTranslations
    ? fieldModified(state.current, state.baseline, field, 'zh') || fieldModified(state.current, state.baseline, field, 'en')
    : fieldModified(state.current, state.baseline, field, language);
  const pending = language !== 'shared' && review?.pending && review.source !== language;
  const reminder = language === 'zh' ? (locale === 'zh' ? '请检查中文' : 'Review Chinese')
    : (locale === 'zh' ? '请检查英文' : 'Review English');
  return {modified, reminderId: pending ? id + '-review' : undefined, reminder,
    placeholder: state.placeholder(field, language),
    acknowledge: () => state.acknowledge(field)};
}

export function useHiddenFieldFeedback(fields: readonly {field: string; language: ContentLocale | 'shared'}[]) {
  const state = useContext(FieldFeedbackContext);
  if (!state) return {modified: false, pending: false};
  return {
    modified: fields.some(({field, language}) => fieldModified(state.current, state.baseline, {field}, language)),
    pending: fields.some(({field, language}) => {
      const review = state.reviews.get(bilingualFieldKey({field}));
      return language !== 'shared' && review?.pending && review.source !== language;
    }),
  };
}

export function ReviewField({id, onConfirm, children}: {id: string; onConfirm: () => void; children: ReactNode}) {
  const {locale} = useUiLocale();
  const noChange = locale === 'zh' ? '无需修改' : 'No changes needed';
  return <details className="field-review">
    <summary><span id={id} role="status">{children}</span></summary>
    <button type="button" className="dashboard-action dashboard-action-text" aria-describedby={id}
      onClick={event => {
        // If this action disappears, return focus to the related field/group.
        const owner = event.currentTarget.closest('.editor-field, .project-methods');
        owner?.querySelector<HTMLElement>('input, textarea, .record-add')?.focus();
        onConfirm();
      }}>{noChange}</button>
  </details>;
}
