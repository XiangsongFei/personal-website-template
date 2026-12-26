'use client';
import { useState, useEffect, type ReactNode } from 'react';
import { Card, rpc, feedback, useText } from '../shared';
import {
  options,
  labels,
  split,
  validYears,
  type Field,
  type Hit,
} from '../../../../lib/talent/model';
type Filters = Record<string, string>;
type Results = { items: Hit[]; more: boolean };
type Query = { filters: Filters; page: number; id?: string };
export function Search({
  scope,
  context,
  actions,
  title,
  refresh = 0,
  paused = false,
}: {
  scope: string;
  context?: Record<string, string>;
  actions?: (hit: Hit) => ReactNode;
  title?: string;
  refresh?: number;
  paused?: boolean;
}) {
  const t = useText();
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState<Filters>({});
  const [query, setQuery] = useState<Query>({ filters: {}, page: 0 });
  const [loaded, setData] = useState<{ query: Query; results: Results }>();
  const data = loaded?.query === query ? loaded.results : undefined;
  const [error, setError] = useState<Error>();
  const { filters, page, id } = query;
  const invalid = !validYears(draft);
  const denied = error?.message === '403' || error?.message === '401';
  const busy = !data && !error;
  const params = JSON.stringify(context ?? {});
  useEffect(() => {
    if (paused) return;
    let live = true,
      serial = 0;
    async function load() {
      const n = ++serial;
      if (document.hidden || !navigator.onLine) {
        if (!navigator.onLine) setError(new Error('offline'));
        setData(undefined);
        return;
      }
      try {
        const extra = JSON.parse(params);
        const result = id
          ? await rpc<Hit | null>(
              scope,
              { action: 'detail', id, ...extra },
              3500,
            )
          : await rpc<Results>(
              scope,
              {
                action: 'search',
                filters,
                page,
                ...extra,
              },
              3500,
            );
        if (live && serial === n) {
          setError(undefined);
          setData({
            query,
            results: !result
              ? { items: [], more: false }
              : 'items' in result
                ? result
                : { items: [result], more: false },
          });
        }
      } catch (e) {
        if (live && serial === n) {
          setData(undefined);
          setError(e as Error);
        }
      }
    }
    void load();
    document.addEventListener('visibilitychange', load);
    window.addEventListener('offline', load);
    window.addEventListener('online', load);
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 4000);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
      window.removeEventListener('offline', load);
      window.removeEventListener('online', load);
    };
  }, [scope, query, filters, id, page, params, refresh, paused]);
  if (paused) return null;
  const name = (key: string) =>
    key === 'q'
      ? t('关键词', 'Keywords')
      : key === 'min'
        ? t('最低工作年限', 'Minimum years')
        : key === 'max'
          ? t('最高工作年限', 'Maximum years')
          : labels[key as Field][t('zh', 'en') === 'zh' ? 0 : 1];
  const primary = ['q', 'roles', 'cities', 'skills', 'type'];
  const input = (key: string) => {
    const terms = split(draft[key] ?? '');
    return (
      <div key={key}>
        <label>
          {name(key)}
          <input
            name={key}
            type="text"
            maxLength={160}
            value={draft[key] ?? ''}
            onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
          />
        </label>
        {options[key as Field] && (
          <details>
            <summary>{t('多选', 'Choose terms')}</summary>
            {options[key as Field]!.map((word) => (
              <button
                type="button"
                key={word}
                aria-pressed={terms.includes(word)}
                onClick={() =>
                  setDraft({
                    ...draft,
                    [key]: (terms.includes(word)
                      ? terms.filter((x) => x !== word)
                      : [...terms, word]
                    ).join(', '),
                  })
                }
              >
                {word}
              </button>
            ))}
          </details>
        )}
      </div>
    );
  };
  const apply = (next: Filters) => {
    setDraft(next);
    if (validYears(next)) {
      setQuery({ filters: next, page: 0 });
      setExpanded(false);
    }
  };
  const message =
    error?.message === '403'
      ? t(
          '当前账户无企业检索权限。',
          'This account has no enterprise search permission.',
        )
      : error
        ? feedback(error, t)
        : '';
  return (
    <div className="s8 s8-search">
      <header>
        <small>
          {t('合成资料 · 仅测试', 'Synthetic records · For testing only')}
        </small>
        <h1>
          {id
            ? t('授权详情', 'Authorized profile')
            : (title ?? t('模拟企业检索', 'Simulated HR search'))}
        </h1>
        {!id && (
          <a href="/dashboard/talent">← {t('求职与人才库', 'Talent pool')}</a>
        )}
      </header>
      {busy && !loaded ? (
        <p role="status">{t('正在验证检索权限…', 'Checking access…')}</p>
      ) : denied ? (
        <p role="alert">
          {message}{' '}
          {error?.message === '401' ? (
            <a href="/login">{t('重新登录', 'Sign in')}</a>
          ) : (
            <a href="/dashboard">{t('返回工作台', 'Dashboard')}</a>
          )}
        </p>
      ) : (
        <>
          {id ? (
            <button onClick={() => setQuery({ filters, page })}>
              {t('返回列表', 'Back to results')}
            </button>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!busy && !invalid) apply(draft);
              }}
            >
              <section>
                {input('q')}
                <button
                  className="s8-filter-toggle"
                  aria-expanded={expanded}
                  type="button"
                  onClick={() => setExpanded(!expanded)}
                >
                  {expanded
                    ? t('收起筛选', 'Hide filters')
                    : t('展开筛选', 'Show filters')}
                </button>
                <div className={expanded ? 's8-filters open' : 's8-filters'}>
                  <div className="s8-grid">{primary.slice(1).map(input)}</div>
                  <details className="s8-advanced">
                    <summary>{t('高级筛选', 'Advanced filters')}</summary>
                    <div className="s8-grid">
                      {[
                        ...Object.keys(options).filter(
                          (k) => !primary.includes(k),
                        ),
                        'min',
                        'max',
                      ].map(input)}
                    </div>
                  </details>
                </div>
                {invalid && (
                  <p role="alert" className="s8-warn">
                    {t(
                      '请输入 0–70 的整数，最低年限不得大于最高年限。',
                      'Enter whole years from 0 to 70. Minimum cannot exceed maximum.',
                    )}
                  </p>
                )}
                <div className="s8-row">
                  {Object.entries(filters)
                    .filter(([, v]) => v.trim())
                    .flatMap(([k, v]) =>
                      (options[k as Field] ? split(v) : [v]).map((part, i) => (
                        <button
                          key={k + i}
                          type="button"
                          className="s8-chip"
                          onClick={() =>
                            apply({
                              ...filters,
                              [k]: options[k as Field]
                                ? split(v)
                                    .filter((x) => x !== part)
                                    .join(', ')
                                : '',
                            })
                          }
                        >
                          {name(k)} · {part} ×
                        </button>
                      )),
                    )}
                </div>
                <div className="s8-actions">
                  <button
                    type="submit"
                    disabled={busy || invalid}
                    className="s8-primary"
                  >
                    {t('搜索', 'Search')}
                  </button>
                  <button type="button" onClick={() => apply({})}>
                    {t('清空', 'Clear')}
                  </button>
                </div>
              </section>
            </form>
          )}
          <p role="status">
            {message ||
              (busy
                ? t('读取中…', 'Loading…')
                : !data?.items.length
                  ? t(
                      '没有匹配结果或授权已失效，请减少筛选条件。',
                      'No results or expired consent. Try fewer filters.',
                    )
                  : !id
                    ? t('本页 ', 'On this page ') +
                      data.items.length +
                      ' · ' +
                      (data.more
                        ? t('还有下一页', 'More results')
                        : t('已是末页', 'Last page'))
                    : '')}
          </p>
          <div className="s8-grid" data-results>
            {data?.items.map((hit) => (
              <Card
                key={hit.id}
                data={hit.fields}
                full={!!id}
                contact={hit.contact}
              >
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
                {actions?.(hit)}
              </Card>
            ))}
          </div>
          {!id && (page > 0 || data?.more) && (
            <div className="s8-row">
              <button
                disabled={!page || busy}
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
        </>
      )}
    </div>
  );
}
