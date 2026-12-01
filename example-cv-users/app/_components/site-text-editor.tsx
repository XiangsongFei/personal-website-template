'use client';

import type {ContentLocale} from '../../lib/editor/draft';
import {editTranslation} from '../../lib/editor/records';
import {
  editableNavigationSections, previewSections, type SiteTextDraft,
} from '../../lib/editor/site-text';
import {FieldMatrix, PairedField} from './paired-field';
import {useUiLocale} from './ui-locale';

type SiteTextKey = keyof NonNullable<SiteTextDraft['translations'][ContentLocale]>;

export function SiteTextField({draft, onChange, field, label}: {
  draft: SiteTextDraft; onChange: (next: SiteTextDraft) => void; field: SiteTextKey; label: string;
}) {
  return <PairedField section="site-text" maxLength={200} identity={{field}} label={label} value={language => draft.translations[language]?.[field] ?? ''}
    onChange={(language, value) => onChange({...draft, translations: editTranslation(draft.translations, language, {[field]: value})})}/>;
}

export function SiteTextEditor({draft, onChange,fileControlsAvailable=false}: {
  draft: SiteTextDraft; onChange: (next: SiteTextDraft) => void; fileControlsAvailable?:boolean;
}) {
  const {locale} = useUiLocale();
  const text = (zh: string, en: string) => locale === 'zh' ? zh : en;
  const sectionLabel = (section: keyof typeof previewSections) => previewSections[section][locale === 'zh' ? 0 : 1];
  const field = (key: SiteTextKey, label: string) =>
    <SiteTextField key={key} draft={draft} onChange={onChange} field={key} label={label}/>;

  return <div className="editor-contact">
    <section aria-labelledby="editor-site-navigation">
      <h3 id="editor-site-navigation">{text('顶部导航短名称', 'Short names in website navigation')}</h3>
      <FieldMatrix>
        {editableNavigationSections.map(section =>
          <PairedField key={section} maxLength={200} identity={{field: 'nav:' + section}} label={sectionLabel(section)} value={language => draft.navigation[language]?.[section] ?? ''}
            onChange={(language, value) => onChange({...draft, navigation: editTranslation(draft.navigation, language, {[section]: value})})}/>)}
      </FieldMatrix>
    </section>
    <section aria-labelledby="editor-site-pdf">
      <h3 id="editor-site-pdf">{text('简历 PDF', 'Resume PDF')}</h3>
      {!fileControlsAvailable&&<p className="editor-note editor-section-note">{text('PDF 上传、引用和下载尚未开放。此处只编辑按钮文字。',
        'PDF upload, referencing and download are unavailable. This field edits the button label.')}</p>}
      <FieldMatrix>{field('portfolioLabel', text('PDF 按钮文字', 'PDF button label'))}</FieldMatrix>
    </section>
  </div>;
}
