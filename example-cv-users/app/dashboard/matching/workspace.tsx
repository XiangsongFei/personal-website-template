'use client';
import { useEffect, useRef, useState } from 'react';
import {
  dimensions,
  empty,
  labels,
  terms,
  valid,
  type Job,
  type Criteria,
  type Criterion,
  type Organization,
  type Page,
  type Match,
} from '../../../lib/matching/model';
import { feedback, useText } from '../talent/shared';
import { useUnsaved } from '../talent/unsaved';
import { Editor } from './editor';
import { Evidence } from './evidence';
import { request, useLive } from './live';

export function Workspace({
  scope,
  initial,
}: {
  scope: string;
  initial: string;
}) {
  const t = useText();
  const changedRef = useRef(false);
  const [selected, choose] = useState(initial);
  const { data: orgs, error } = useLive<Organization[]>(
    scope,
    {
      action: 'spaces',
    },
    0,
    true,
  );
  const org = orgs?.find((o) => o.id === selected);
  const name = (o: Organization) =>
    t(o.profile.zh, o.profile.en) || o.profile.zh || o.profile.en;
  return (
    <div className="s8 matching">
      <header>
        <small>EXAMPLE CV · {t('合成体验', 'Local rehearsal')}</small>
        <h1>{t('岗位对照', 'Job comparison')}</h1>
        <p>
          {t(
            '根据本人授权的工作信息逐项对照。没有评分、排名或自动录用建议。',
            'Compare only disclosed work information. There is no score, ranking or hiring decision.',
          )}
        </p>
        <div className="s8-row">
          <a href="/dashboard/enterprise">{t('企业工作台', 'Enterprise')}</a>
          <a href="/dashboard/talent">
            {t('我的人才资料', 'My talent profile')}
          </a>
        </div>
      </header>
      {error ? (
        <p role="alert">
          {feedback(error, t)}{' '}
          {t(
            '联网后自动重验，必要时重新选择岗位。',
            'Access is rechecked on reconnect. Reselect a draft if needed.',
          )}
        </p>
      ) : null}
      {!orgs ? (
        <p>{t('核对身份…', 'Checking access…')}</p>
      ) : (
        <>
          <label className="match-mode">
            {t('当前工作区', 'Workspace')}
            <select
              disabled={!!error}
              data-space
              value={selected}
              onChange={(e) => {
                if (
                  !changedRef.current ||
                  window.confirm(
                    t('放弃未保存的条件？', 'Discard unsaved criteria?'),
                  )
                ) {
                  changedRef.current = false;
                  choose(e.target.value);
                }
              }}
            >
              <option value="">
                {t('个人 · 对照我的授权资料', 'Personal · compare my profile')}
              </option>
              {selected && !org && (
                <option value={selected}>
                  {t('当前不可用', 'Unavailable')}
                </option>
              )}
              {orgs.map((o) => (
                <option value={o.id} key={o.id}>
                  {name(o)}
                </option>
              ))}
            </select>
          </label>
          {selected && !org ? (
            <p role="alert">
              {t(
                '企业资格或成员权限已失效，请返回工作台核对。',
                'Company access is no longer available. Check your workspace.',
              )}
            </p>
          ) : org ? (
            <Company
              key={org.id}
              suspended={!!error}
              changedRef={changedRef}
              org={org}
              scope={scope}
            />
          ) : (
            <Personal scope={scope} suspended={!!error} />
          )}
        </>
      )}
    </div>
  );
}
function Company({
  org,
  scope,
  changedRef,
  suspended,
}: {
  suspended: boolean;
  org: Organization;
  scope: string;
  changedRef: { current: boolean };
}) {
  const t = useText();
  const [pending, block] = useState(false);
  const [reload, refresh] = useState(0);
  const { data: jobs, error } = useLive<Job[]>(
    scope,
    suspended ? null : { action: 'jobs', org: org.id },
    reload,
  );
  const [jobName, setJobName] = useState(''),
    [filter, setFilter] = useState('');
  const [epoch, reset] = useState(0);
  const [current, select] = useState<Job>();
  const [draft, edit] = useState<Criteria>(empty);
  const [dirty, setDirty] = useState(false);
  useUnsaved(dirty || pending);
  useEffect(() => {
    changedRef.current = dirty || pending;
    return () => {
      changedRef.current = false;
    };
  }, [changedRef, dirty, pending]);
  const [busy, setBusy] = useState(false);
  const [message, note] = useState('');
  const key = useRef('');
  const saving = useRef(false);
  const writable = org.role !== 'VIEWER';
  const stale =
    current &&
    jobs &&
    !jobs.some((x) => x.id === current.id && x.revision === current.revision);
  function choose(job?: Job) {
    if (suspended || saving.current) return;
    if (
      (dirty || pending) &&
      !window.confirm(t('放弃未保存的条件？', 'Discard unsaved criteria?'))
    )
      return;
    block(false);
    reset((n) => n + 1);
    edit(job?.spec ?? empty());
    setJobName(job?.name ?? '');
    select(job);
    key.current = '';
    note('');
    setDirty(false);
  }
  async function save() {
    if (suspended || !valid(draft) || saving.current || stale || !writable)
      return;
    saving.current = true;
    setBusy(true);
    note('');
    key.current ||= crypto.randomUUID();
    try {
      const result = await request<{ id: string; revision: number }>(scope, {
        action: 'save',
        org: org.id,
        job: current?.id ?? null,
        request: key.current,
        revision: current?.revision ?? 0,
        name: jobName.trim(),
        spec: draft,
      });
      select({ ...result, name: jobName.trim(), spec: draft, updated: '' });
      setFilter('');
      key.current = '';
      setDirty(false);
      refresh((n) => n + 1);
      note('saved');
    } catch (e) {
      note((e as Error).message);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      <section className="s8-overview">
        <h2>{t('岗位草稿', 'Job drafts')}</h2>
        <p>
          {t(
            '仅团队内可见。保存不会发布职位或邀请任何人。',
            'Private to this organization. Saving does not publish a vacancy or send invitations.',
          )}
        </p>
        {error ? (
          <p role="alert">{feedback(error, t)}</p>
        ) : !jobs ? (
          <p>{t('正在读取…', 'Loading…')}</p>
        ) : (
          <>
            <label>
              {t('搜索内部岗位', 'Find a draft')}
              <input
                type="search"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </label>
            {org.role === 'VIEWER' && (
              <p>
                {t(
                  '当前为只读成员，不能保存修改。',
                  'Read-only membership. Editing is unavailable.',
                )}
              </p>
            )}
            <div className="s8-row">
              {writable && (
                <button data-job="new" disabled={busy} onClick={() => choose()}>
                  {t('新建岗位', 'New draft')}
                </button>
              )}
              {jobs
                .filter((j) =>
                  [j.name, j.id, ...j.spec.roles.flatMap((c) => terms.roles[c])]
                    .join(' ')
                    .toLowerCase()
                    .includes(filter.trim().toLowerCase()),
                )
                .map((job) => {
                  const k = job.spec.roles.length ? 'roles' : 'skills';
                  const term = terms[k][job.spec[k][0]];
                  return (
                    <button
                      key={job.id}
                      data-job={job.id}
                      disabled={busy}
                      aria-pressed={current?.id === job.id}
                      onClick={() => choose(job)}
                    >
                      {job.name || t(term[0], term[1])} · {job.id.slice(0, 6)} ·
                      v{job.revision}
                      <br />
                      <time dateTime={job.updated}>
                        {t('更新于', 'Updated')}{' '}
                        {new Date(job.updated).toLocaleString(
                          t('zh-CN', 'en-US'),
                        )}
                      </time>
                    </button>
                  );
                })}
            </div>
            {!jobs.length && <p>{t('暂无岗位草稿。', 'No saved drafts.')}</p>}
          </>
        )}
      </section>
      {writable && (
        <details className="match-edit" open={!current || dirty}>
          <summary>
            {current
              ? t('编辑条件', 'Edit criteria')
              : t('填写岗位条件', 'Define criteria')}
          </summary>
          <fieldset disabled={busy || suspended}>
            <label>
              {t(
                '内部岗位名称（不参与筛选）',
                'Internal name (not used for filtering)',
              )}
              <input
                type="text"
                name="job-name"
                maxLength={80}
                value={jobName}
                onChange={(e) => {
                  setJobName(e.target.value);
                  setDirty(true);
                  key.current = '';
                  note('');
                }}
              />
            </label>
            <Editor
              key={
                epoch +
                ':' +
                (current ? current.id + ':' + current.revision : 'new')
              }
              onPending={(v) => {
                block(v);
                note('');
              }}
              value={draft}
              change={(next) => {
                edit(next);
                setDirty(true);
                key.current = '';
                note('');
              }}
            />
            <button
              className="s8-primary"
              data-action="save-job"
              disabled={pending || !valid(draft) || !dirty || !!stale || !jobs}
              onClick={save}
            >
              {t('保存岗位草稿', 'Save job draft')}
            </button>
          </fieldset>
        </details>
      )}
      {(dirty || pending) && (
        <p role="status">{t('有未保存的条件。', 'Unsaved criteria.')}</p>
      )}
      {stale && (
        <p role="alert">
          {t(
            '此版本已更改，旧结果已清空。请重新选择岗位。',
            'Draft version changed. Results cleared. Select the current version.',
          )}
        </p>
      )}
      <p role="status">
        {busy
          ? t('正在保存…', 'Saving…')
          : message === 'saved'
            ? t('已保存草稿', 'Draft saved')
            : message
              ? feedback(new Error(message), t)
              : dirty
                ? t('修改尚未保存', 'Unsaved changes')
                : ''}
      </p>
      {jobs && current && !pending && !stale && !dirty && (
        <Directory
          key={current.id + ':' + current.revision}
          scope={scope}
          org={org.id}
          job={current}
        />
      )}
    </>
  );
}
function Directory({
  scope,
  org,
  job,
}: {
  scope: string;
  org: string;
  job: Job;
}) {
  const t = useText();
  const [only, setOnly] = useState<Criterion[]>([]);
  const [page, go] = useState(0);
  const [review, inspect] = useState<Pick<Match, 'id' | 'revision'>>();
  const [started, start] = useState(0);
  const basis = { org, job: job.id, revision: job.revision };
  const { data, error } = useLive<Page | Match | null>(
    scope,
    !started
      ? null
      : review
        ? {
            action: 'inspect',
            ...basis,
            id: review.id,
            version: review.revision,
          }
        : { action: 'find', ...basis, only, page },
    started,
  );
  const listing = data && 'items' in data ? data : null;
  const rows = listing ? listing.items : data && 'facts' in data ? [data] : [];
  const spec = job.spec;
  const keys: Criterion[] = [...dimensions, 'years'];
  const available = keys.filter((k) =>
    k === 'years' ? spec.years !== null : spec[k].length > 0,
  );
  return (
    <section>
      <h2>
        {t('人工复核', 'Manual review')} · v{job.revision}
      </h2>
      <p>
        {t(
          '按最近授权排序。默认包含信息未知的资料。勾选后，只显示该项有明确符合依据的资料。按当前技能逻辑筛选，其他多选为任一。',
          'Latest consent first. Unknown fields are included by default. Select a filter to require explicit evidence. Use the selected skill logic. Other groups match any listed option.',
        )}
      </p>
      {review ? (
        <button onClick={() => inspect(undefined)}>
          {t('返回本页', 'Back to this page')}
        </button>
      ) : (
        <>
          <div className="s8-row">
            {available.map((k) => (
              <label key={k} className="s8-check">
                <input
                  type="checkbox"
                  data-filter={k}
                  checked={only.includes(k)}
                  onChange={(e) => {
                    go(0);
                    setOnly(
                      e.target.checked
                        ? [...only, k]
                        : only.filter((x) => x !== k),
                    );
                  }}
                />
                {t(labels[k][0], labels[k][1])}{' '}
                {k === 'skills'
                  ? spec.skillMode === 'any'
                    ? 'OR'
                    : 'AND'
                  : ''}{' '}
                ·{' '}
                {k === 'years'
                  ? spec.years
                  : spec[k]
                      .map((v) => t(terms[k][v][0], terms[k][v][1]))
                      .join(' / ')}
              </label>
            ))}
          </div>
          <button
            className="s8-primary"
            data-action="find"
            onClick={() => {
              go(0);
              start((n) => n + 1);
            }}
          >
            {t('查看对照结果', 'Compare profiles')}
          </button>
          <button
            onClick={() => {
              go(0);
              setOnly([]);
            }}
          >
            {t('清空筛选', 'Clear filters')}
          </button>
        </>
      )}
      {started > 0 &&
        (error ? (
          <p role="alert">{feedback(error, t)}</p>
        ) : data === undefined ? (
          <p>{t('核对最新授权…', 'Checking current consent…')}</p>
        ) : !rows.length ? (
          <p role="status">
            {t(
              '没有匹配结果或授权已失效。',
              'No results or authorization expired.',
            )}
          </p>
        ) : (
          <>
            <div className="match-results">
              {rows.map((row) => (
                <article key={row.id} className="s8-card" data-match={row.id}>
                  <small>
                    {t('人才代号', 'Profile')} · {row.id.slice(0, 8)} · v
                    {row.revision}
                  </small>
                  {review ? (
                    <Evidence spec={spec} facts={row.facts} />
                  ) : (
                    <details>
                      <summary>{t('查看逐项依据', 'Show evidence')}</summary>
                      <Evidence spec={spec} facts={row.facts} />
                    </details>
                  )}
                  {review ? (
                    <p>
                      {t(
                        '请人工核实未列明的条件。联系须在企业工作台再次取得许可。',
                        'Verify unlisted conditions manually. Contact requires a new check in the enterprise workspace.',
                      )}
                    </p>
                  ) : (
                    <button
                      data-action="inspect"
                      onClick={() =>
                        inspect({ id: row.id, revision: row.revision })
                      }
                    >
                      {t('单独复核', 'Review individually')}
                    </button>
                  )}
                  <p>
                    {row.contact
                      ? t(
                          '可前往企业工作台复核联系资格',
                          'Contact may be reviewed in the enterprise workspace',
                        )
                      : t('当前不可联系', 'Contact unavailable')}
                  </p>
                </article>
              ))}
            </div>
            {listing && (
              <div className="s8-row">
                <button disabled={!page} onClick={() => go(page - 1)}>
                  {t('上一页', 'Previous')}
                </button>
                {page + 1}
                <button disabled={!listing.more} onClick={() => go(page + 1)}>
                  {t('下一页', 'Next')}
                </button>
              </div>
            )}
          </>
        ))}
    </section>
  );
}
function Personal({ scope, suspended }: { scope: string; suspended: boolean }) {
  const t = useText();
  const [pending, block] = useState(false);
  const [value, change] = useState<Criteria>(empty);
  const [spec, set] = useState<Criteria>();
  const [check, renew] = useState(0);
  const { data, error } = useLive<{ facts: Criteria; revision: number } | null>(
    scope,
    spec && !suspended ? { action: 'compare', spec } : null,
    check,
  );
  return (
    <section>
      <h2>{t('我的岗位对照', 'My comparison')}</h2>
      <p>
        {t(
          '只读取你当前同意检索的版本。不会读取私人草稿、修改资料或保存这些条件。',
          'Only your currently searchable version is used. Your private draft is never read or changed. These criteria are not saved.',
        )}
      </p>
      <Editor
        onPending={(v) => {
          block(v);
          set(undefined);
        }}
        value={value}
        change={(next) => {
          change(next);
          set(undefined);
        }}
      />
      <button
        className="s8-primary"
        disabled={suspended || pending || !valid(value)}
        data-action="compare"
        onClick={() => {
          set(value);
          renew((n) => n + 1);
        }}
      >
        {t('对照我的授权资料', 'Compare with my profile')}
      </button>
      {spec &&
        !suspended &&
        (error ? (
          <p role="alert">{feedback(error, t)}</p>
        ) : data === undefined ? (
          <p>{t('正在读取…', 'Loading…')}</p>
        ) : data === null ? (
          <p>
            {t('暂无有效的可检索版本。', 'No currently searchable version.')}{' '}
            <a href="/dashboard/talent">
              {t('核对授权设置', 'Review consent')}
            </a>
          </p>
        ) : (
          <article data-self={data.revision}>
            <Evidence spec={spec} facts={data.facts} personal />
          </article>
        ))}
    </section>
  );
}
