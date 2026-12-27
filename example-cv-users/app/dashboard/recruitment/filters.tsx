'use client';
import { useState } from 'react';
import { labels } from '../../../lib/recruitment/disclosure';
import {
  vocabularyFor,
  filterKeys,
  keywordCodes,
  validFilters,
  type FilterKey,
  type Filters,
} from '../../../lib/recruitment/search';
import {
  dimensions,
  type Criterion,
  type Criteria,
} from '../../../lib/matching/model';
import { useText } from '../talent/shared';

export type Selection = {
  filters: Filters;
  sort: 'newest' | 'oldest';
  only?: Criterion[];
};
export const initialSearch = (): Selection => ({ filters: {}, sort: 'newest' });
export function FiltersPanel({
  apply,
  invalidate,
  job,
  dirty,
}: {
  apply: (s: Selection, clear?: boolean) => void;
  invalidate: () => void;
  job?: Criteria;
  dirty: boolean;
}) {
  const t = useText(),
    [keyword, enter] = useState(''),
    [draft, edit] = useState<Filters>({}),
    [sort, order] = useState<Selection['sort']>('newest');
  const available = ([...dimensions, 'years'] as const).filter((k) =>
    k === 'years' ? job?.years != null : !!job?.[k].length,
  );
  const [only, choose] = useState<Criterion[]>([...available]);
  const keywords = keywordCodes(keyword);
  const filters = keyword.trim() ? { ...draft, keywords } : draft;
  const outOfRange = !validFilters(draft);
  const unknown = !!keyword.trim() && !keywords.length;
  function select(k: FilterKey, code: string) {
    const set = draft[k] ?? [],
      next = set.includes(code)
        ? set.filter((x) => x !== code)
        : [...set, code],
      copy = { ...draft };
    if (next.length) copy[k] = next;
    else delete copy[k];
    invalidate();
    edit(copy);
  }
  function filterGroup(k: FilterKey) {
    const codes = draft[k] ?? [];
    return (
      <details className="filter-options" key={k}>
        <summary>
          {t(...labels[k])}
          {codes.length > 0 && ' · ' + codes.length}
        </summary>
        <div className="career-choices">
          {Object.entries(vocabularyFor(k)).map(([code, words]) => (
            <label key={code}>
              <input
                type="checkbox"
                data-filter={k + '-' + code}
                checked={codes.includes(code)}
                disabled={!codes.includes(code) && codes.length >= 10}
                onChange={() => select(k, code)}
              />
              {t(words[0], words[1])}
            </label>
          ))}
        </div>
      </details>
    );
  }
  function clear() {
    enter('');
    edit({});
    order('newest');
    choose([]);
    apply({ ...initialSearch(), ...(job ? { only: [] } : {}) }, true);
  }
  return (
    <div className="selection-panel">
      {job && (
        <fieldset>
          <legend>{t('本次使用的岗位条件', 'Required for this search')}</legend>
          <p>
            {t(
              '取消勾选仅改变筛选，详情仍解释全部岗位条件。',
              'Unchecking a criterion changes filtering only. All requirements remain visible during review.',
            )}
          </p>
          <div className="career-choices">
            {available.map((k) => (
              <label key={k}>
                <input
                  data-criterion={k}
                  type="checkbox"
                  checked={only.includes(k)}
                  onChange={() => {
                    choose(
                      only.includes(k)
                        ? only.filter((x) => x !== k)
                        : [...only, k],
                    );
                    invalidate();
                  }}
                />
                {t(...labels[k])}
                {k === 'skills' &&
                  (job.skillMode === 'any' ? ' · OR' : ' · AND')}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <label>
        {t('岗位或技能关键词', 'Role or skill keyword')}
        <input
          type="search"
          name="keyword"
          value={keyword}
          maxLength={60}
          placeholder={t('如：前端、React', 'Try Frontend or React')}
          onChange={(e) => {
            enter(e.target.value);
            invalidate();
          }}
        />
      </label>
      {unknown && (
        <p role="alert">
          {t(
            '未匹配岗位或技能词表，请选择下方条件。',
            'No matching term. Choose from the filters below.',
          )}
        </p>
      )}
      <div className="filter-grid">
        {filterKeys.slice(0, 4).map(filterGroup)}
      </div>
      <details className="career-group">
        <summary>{t('高级筛选', 'Advanced filters')}</summary>
        <div className="filter-grid">
          {(['min', 'max'] as const).map((k) => (
            <label key={k}>
              {k === 'min'
                ? t('最低年限', 'Minimum years')
                : t('最高年限', 'Maximum years')}
              <input
                name={k}
                aria-invalid={outOfRange}
                type="number"
                min="0"
                max="30"
                value={draft[k] ?? ''}
                onChange={(e) => {
                  const copy = { ...draft };
                  if (e.target.value === '') delete copy[k];
                  else copy[k] = Number(e.target.value);
                  edit(copy);
                  invalidate();
                }}
              />
            </label>
          ))}
          {filterKeys.slice(4).map(filterGroup)}
        </div>
        <label>
          {t('按授权更新时间', 'Approval time')}
          <select
            name="sort"
            value={sort}
            onChange={(e) => {
              order(e.target.value === 'oldest' ? 'oldest' : 'newest');
              invalidate();
            }}
          >
            <option value="newest">{t('最新优先', 'Newest first')}</option>
            <option value="oldest">{t('较早优先', 'Oldest first')}</option>
          </select>
        </label>
      </details>
      {outOfRange && (
        <p role="alert">
          {t(
            '请输入 0 到 30 的整数，最低年限不能大于最高年限。',
            'Use whole years from 0 to 30. Minimum cannot exceed maximum.',
          )}
        </p>
      )}
      <div className="s8-row">
        {keyword && (
          <button
            onClick={() => {
              enter('');
              invalidate();
            }}
          >
            {keyword} ×
          </button>
        )}
        {filterKeys.flatMap((k) =>
          (draft[k] ?? []).map((code) => {
            const words = vocabularyFor(k)[code];
            const label = t(words[0], words[1]);
            return (
              <button
                key={k + code}
                aria-label={t('移除', 'Remove') + ' ' + label}
                onClick={() => select(k, code)}
              >
                {label} ×
              </button>
            );
          }),
        )}
        {(['min', 'max'] as const).map(
          (k) =>
            draft[k] !== undefined && (
              <button
                key={k}
                onClick={() => {
                  const copy = { ...draft };
                  delete copy[k];
                  edit(copy);
                  invalidate();
                }}
              >
                {k === 'min' ? '≥' : '≤'} {draft[k]} {t('年', 'years')} ×
              </button>
            ),
        )}
      </div>
      <div className="s8-row">
        <button
          className="s8-primary"
          disabled={!dirty || outOfRange || unknown}
          onClick={() => apply({ filters, sort, ...(job ? { only } : {}) })}
        >
          {t('应用筛选', 'Apply filters')}
        </button>
        <button onClick={clear}>{t('清空筛选', 'Clear filters')}</button>
      </div>
    </div>
  );
}
