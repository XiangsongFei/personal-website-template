'use client';
import { useState, useEffect } from 'react';
import { Card, rpc, feedback, useText } from '../shared';
import {
  options,
  labels,
  split,
  type Field,
  type Hit,
} from '../../../../lib/talent/model';
type Filters = Record<string, string>;
type Results = { items: Hit[]; more: boolean };
export function Search({ scope }: { scope: string }) {
  const t = useText();
  const [draft, setDraft] = useState<Filters>({});
  const [query, setQuery] = useState<{
    filters: Filters;
    page: number;
    id?: string;
  }>({ filters: {}, page: 0 });
  const [loaded, setData] = useState<{
    query: typeof query;
    results: Results;
  }>();
  const data = loaded?.query === query ? loaded.results : undefined;
  const [notice, setNotice] = useState('');
  const { filters, page, id } = query;
  useEffect(() => {
    let live = true,
      serial = 0;
    async function load() {
      const n = ++serial;
      setData(undefined);
      setNotice('');
      if (document.hidden) return;
      try {
        const result = id
          ? await rpc<Hit | null>(scope, { action: 'detail', id })
          : await rpc<Results>(scope, { action: 'search', filters, page });
        if (live && serial === n)
          setData({
            query,
            results: !result
              ? { items: [], more: false }
              : 'items' in result
                ? result
                : { items: [result], more: false },
          });
      } catch (e) {
        if (live && serial === n) setNotice(feedback(e, t));
      }
    }
    void load();
    document.addEventListener('visibilitychange', load);
    const refresh = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 30000);
    return () => {
      live = false;
      clearInterval(refresh);
      document.removeEventListener('visibilitychange', load);
    };
  }, [query, scope]);
  const keys = Object.keys(options) as Field[];
  return (
    <div className="s8">
      <header>
        <small>
          {t('合成资料 · 仅测试', 'Synthetic records · For testing only')}
        </small>
        <h1>
          {id
            ? t('授权详情', 'Authorized profile')
            : t('模拟企业检索', 'Simulated HR search')}
        </h1>
        <a href="/dashboard/talent">← {t('我的人才库', 'My profile')}</a>
      </header>
      {id ? (
        <p>
          <button onClick={() => setQuery({ filters, page })}>
            {t('返回列表', 'Back to results')}
          </button>
        </p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setQuery({ filters: draft, page: 0 });
          }}
        >
          <section>
            <div className="s8-grid">
              {['q', ...keys, 'min', 'max'].map((k) => {
                const label =
                  k === 'q'
                    ? t('关键词', 'Keywords')
                    : k === 'min'
                      ? t('最低工作年限', 'Minimum years')
                      : k === 'max'
                        ? t('最高工作年限', 'Maximum years')
                        : t(labels[k as Field][0], labels[k as Field][1]);
                return (
                  <div key={k}>
                    <label>
                      {label}
                      <input
                        type="text"
                        name={k}
                        value={draft[k] ?? ''}
                        maxLength={160}
                        onChange={(e) =>
                          setDraft({ ...draft, [k]: e.target.value })
                        }
                      />
                    </label>
                    {options[k as Field] && (
                      <details>
                        <summary>{t('多选', 'Choose terms')}</summary>
                        {options[k as Field]!.map((word) => {
                          const current = split(draft[k] ?? '');
                          const on = current.includes(word);
                          return (
                            <button
                              key={word}
                              type="button"
                              aria-pressed={on}
                              onClick={() =>
                                setDraft({
                                  ...draft,
                                  [k]: (on
                                    ? current.filter((w) => w !== word)
                                    : [...current, word]
                                  ).join(', '),
                                })
                              }
                            >
                              {word}
                            </button>
                          );
                        })}
                      </details>
                    )}
                  </div>
                );
              })}
            </div>
            <p>
              {t(
                '同一项匹配任一选词，不同项需同时满足。按最近授权排序。',
                'Any term within a field, all fields together. Latest consent first.',
              )}
            </p>
            <button className="s8-primary" type="submit">
              {t('搜索', 'Search')}
            </button>{' '}
            <button
              type="button"
              onClick={() => {
                setDraft({});
                setQuery({ filters: {}, page: 0 });
              }}
            >
              {t('清空', 'Clear')}
            </button>
          </section>
        </form>
      )}
      <p role="status">
        {notice ||
          (!data
            ? t('读取中…', 'Loading…')
            : !data.items.length
              ? t(
                  '没有匹配结果或授权已失效',
                  'No results or permission expired',
                )
              : '')}
      </p>
      <div className="s8-grid" data-results>
        {data?.items.map((hit) => (
          <div key={hit.id}>
            <Card data={hit.fields} full={!!id} />
            {!id && (
              <button
                data-detail={hit.id}
                onClick={() => {
                  setQuery({ ...query, id: hit.id });
                  window.scrollTo(0, 0);
                }}
              >
                {t('查看详情', 'View details')}
              </button>
            )}
          </div>
        ))}
      </div>
      {!id && (
        <div className="s8-row">
          <button
            disabled={!page}
            onClick={() => setQuery({ filters, page: page - 1 })}
          >
            {t('上一页', 'Previous')}
          </button>
          {page + 1}
          <button
            disabled={!data?.more}
            onClick={() => setQuery({ filters, page: page + 1 })}
          >
            {t('下一页', 'Next')}
          </button>
        </div>
      )}
    </div>
  );
}
