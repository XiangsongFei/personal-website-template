'use client';

import {useId,useRef} from 'react';
import type {ContentLocale} from '../../lib/editor/draft';
import {editBothTranslations, editTranslation, newAward, type AwardDraft} from '../../lib/editor/records';
import {RecordField, RepeatableEditor} from './repeatable-editor';
import {FieldMatrix, PairedField} from './paired-field';
import {useUiLocale} from './ui-locale';

function SharedAwardYear({row, onChange}: {row: AwardDraft; onChange: (year: string) => void}) {
  const {locale} = useUiLocale();
  const text = (zh: string, en: string) => locale === 'zh' ? zh : en;
  const hint = useId();
  const root = useRef<HTMLDivElement>(null);
  const zh = row.translations.zh?.year ?? '', en = row.translations.en?.year ?? '';
  const differs = zh !== en;
  function choose(year:string) {
    root.current?.querySelector('input')?.focus();
    onChange(year);
  }
  return <div className="award-year" ref={root}>
    <RecordField identity={{item:row.clientId,field:'year'}} label={text('年份', 'Year')} value={differs ? '' : zh}
      compact sharedRow sharedTranslations describedBy={differs ? hint : undefined} onChange={onChange}/>
    {differs && <div className="editor-shared-url-conflict">
      <p className="editor-note" id={hint}>{text('两个年份原值已保留。输入一个年份，或选择一个原值统一。', 'Both original years are preserved. Enter a year or choose one original value for both.')}</p>
      <dl>
        <div><dt lang="zh-CN">中文</dt><dd>{zh || text('未填写','Blank')}<button type="button" className="dashboard-action dashboard-action-text"
          onClick={() => choose(zh)}>{text('使用中文原值','Use Chinese value')}</button></dd></div>
        <div><dt lang="en">English</dt><dd>{en || text('未填写','Blank')}<button type="button" className="dashboard-action dashboard-action-text"
          onClick={() => choose(en)}>{text('使用英文原值','Use English value')}</button></dd></div>
      </dl>
    </div>}
  </div>;
}

export function AwardsEditor({rows, contentLocale, onChange}: {
  rows: readonly AwardDraft[]; contentLocale: ContentLocale; onChange: (rows: readonly AwardDraft[]) => void;
}) {
  const {locale} = useUiLocale();
  const text = (zh: string, en: string) => locale === 'zh' ? zh : en;
  return <RepeatableEditor rows={rows} onChange={onChange} create={newAward}
    caption={row => (row.translations[contentLocale]?.name?.trim() || text('荣誉奖项', 'Award'))}
    addLabel={text('＋ 添加奖项', '＋ Add award')}
    emptyLabel={text('暂无奖项。', 'No awards yet.')}
    fields={(row, update) => {
      return <div className="award-fields">
        <FieldMatrix>
          <PairedField identity={{item: row.clientId, field: 'name'}} label={text('奖项名称', 'Award name')} value={language => row.translations[language]?.name ?? ''} maxLength={20_000}
          onChange={(language, name) => update({...row, translations: editTranslation(row.translations, language, {name})})}/>
        </FieldMatrix>
        <SharedAwardYear row={row} onChange={year=>update({...row, translations:editBothTranslations(row.translations,{year})})}/>
      </div>;
    }}/>
}
