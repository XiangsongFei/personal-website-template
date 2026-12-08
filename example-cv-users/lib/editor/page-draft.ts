import {cancelModule, profileLocalized, type EditorModule, type LocalDraft} from './draft.ts';
import {sectionTitleField, type SiteTextDraft} from './site-text.ts';
import type {DraftTranslations} from './records.ts';

type SiteTextField = keyof NonNullable<SiteTextDraft['translations']['zh']>;
const contactFields = ['contactFocusHeading', 'contactStatusHeading'] as const;
const profileFields = (Object.keys(profileLocalized) as (keyof typeof profileLocalized)[])
  .filter(field => !contactFields.some(contactField => field === contactField));

function siteFields(page: EditorModule): readonly SiteTextField[] {
  if (page === 'profile') return ['updatedAtLabel'];
  if (page === 'projects') return ['projectHeading', 'kaggleLabel'];
  if (page === 'site-text') return ['portfolioLabel'];
  const title = sectionTitleField(page);
  return title ? [title] : [];
}

export function pageDraftOwners(page: EditorModule): readonly EditorModule[] {
  if (page === 'contact') return ['contact', 'profile'];
  if (page !== 'site-text' && siteFields(page).length) return [page, 'site-text'];
  return [page];
}

function copyTranslations<T>(target: DraftTranslations<T>, source: DraftTranslations<T>, fields: readonly (keyof T)[]) {
  const translations = {...target};
  for (const language of ['zh', 'en'] as const) {
    const next: Partial<T> = {...target[language]};
    for (const field of fields) {
      const value = source[language]?.[field];
      if (value === undefined) delete next[field];
      else next[field] = value;
    }
    if (Object.keys(next).length) translations[language] = next;
    else delete translations[language];
  }
  return translations;
}

// An RPC owns the whole resource. Copy just the visible page's fields onto
// its saved baseline for a write, or in reverse for a page-local undo.
export function copyPageDraft(target: LocalDraft, source: LocalDraft, page: EditorModule, owner: EditorModule): LocalDraft {
  if (owner === 'site-text') {
    const current = target[owner], incoming = source[owner];
    return {...target, [owner]: {
      navigation: page === 'site-text' ? incoming.navigation : current.navigation,
      translations: copyTranslations(current.translations, incoming.translations, siteFields(page)),
    }};
  }
  if (owner === 'profile') {
    const current = target.profile, incoming = source.profile;
    const fields = page === 'contact' ? contactFields : profileFields;
    return {...target, profile: {
      shared: page === 'contact' ? current.shared : incoming.shared,
      translations: {
        zh: {...current.translations.zh, ...Object.fromEntries(fields.map(field => [field, incoming.translations.zh[field]]))},
        en: {...current.translations.en, ...Object.fromEntries(fields.map(field => [field, incoming.translations.en[field]]))},
      },
    }};
  }
  return cancelModule(target, owner, source);
}
