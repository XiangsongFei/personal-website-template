'use client';
import { useState } from 'react';
import { useText } from '../talent/shared';

// Local filter over the authorized page. Keep the filter outside individual
// rows so refreshing a revision cannot attach the previous draft to it.
export function useQueueFilter() {
  const [query, search] = useState('');
  const [state, select] = useState('');
  const term = query.trim().normalize('NFKC').toLowerCase();
  return {
    query,
    search,
    state,
    select,
    clear() {
      search('');
      select('');
    },
    matches(label: string, status?: string) {
      return (
        (!state || state === status) &&
        label.normalize('NFKC').toLowerCase().includes(term)
      );
    },
  };
}

export function QueueFilters({
  filter,
  count,
  total,
  desk = false,
}: {
  filter: ReturnType<typeof useQueueFilter>;
  count: number;
  total: number;
  desk?: boolean;
}) {
  const t = useText();
  const active = !!(filter.query || filter.state);
  if (total < 2 && !active) return null;
  return (
    <div
      className="staff-filter"
      role="search"
      aria-label={
        desk
          ? t('筛选本页工单', 'Filter cases on this page')
          : t('筛选本批待审申请', 'Filter pending applications in this batch')
      }
    >
      <label>
        {desk
          ? t('本页工单编号', 'Case reference on this page')
          : t('本批企业名称', 'Organization in this batch')}
        <input
          type="search"
          autoComplete="off"
          maxLength={90}
          value={filter.query}
          onChange={(e) => filter.search(e.target.value)}
        />
      </label>
      {desk && (
        <label>
          {t('工单状态', 'Case status')}
          <select
            value={filter.state}
            onChange={(e) => filter.select(e.target.value)}
          >
            <option value="">{t('全部状态', 'All statuses')}</option>
            <option value="open">{t('待处理', 'Open')}</option>
            <option value="review">
              {t('人工处理中', 'Under manual review')}
            </option>
            <option value="closed">{t('已结束', 'Closed')}</option>
          </select>
        </label>
      )}
      <button type="button" disabled={!active} onClick={filter.clear}>
        {t('清空筛选', 'Clear filters')}
      </button>
      <p role="status">
        {count
          ? t('显示', 'Showing') + ' ' + count + ' / ' + total
          : t(
              '当前列表没有匹配项，请更改或清空筛选。',
              'No matches in this list. Change or clear the filters.',
            )}
      </p>
    </div>
  );
}
