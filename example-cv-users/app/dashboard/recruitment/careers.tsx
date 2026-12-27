'use client';
import { useState } from 'react';
import { feedback, useText } from '../talent/shared';
import { Profile } from './editor';
import { useRead, useMutation } from './use-api';
import { Mail, Support } from './communication';
import { Organizations } from './organizations';
import { JobEditor } from './hiring';
const panels = [
  [8, '求职资料', 'My profile'],
  [9, '企业与招聘', 'Organizations'],
  [10, '站内意向', 'Contact requests'],
  [11, '本人对照', 'Self comparison'],
  [13, '服务与反馈', 'Service & feedback'],
] as const;
export function Careers({
  scope,
  enabled,
}: {
  scope: string;
  enabled: number[];
}) {
  const t = useText(),
    api = useMutation(scope);
  const [selected, set] = useState(8);
  const { data, error } = useRead<{
    stages: number[];
    duty: string | null;
    unread?: number;
  }>(api, { op: 'modules' });
  const stages = data?.stages.filter((v) => enabled.includes(v)) ?? [];
  const tabs = panels.filter(
    ([id]) => stages.includes(id) && (id !== 11 || stages.includes(8)),
  );
  const current = tabs.some(([id]) => id === selected)
    ? selected
    : tabs[0]?.[0];
  const staffPanel =
    data?.duty === 'review' && stages.includes(9)
      ? { id: 9, title: t('企业认证审核', 'Organization review') }
      : data?.duty === 'operations' && stages.includes(13)
        ? { id: 13, title: t('运营工单处理', 'Operations desk') }
        : null;
  const unread =
    current !== 10 && stages.includes(10) ? (data?.unread ?? 0) : 0;
  function selectPanel(id: number) {
    if (!tabs.some(([stage]) => stage === id) || api.busy || api.pending)
      return;

    if (id === current) return;
    if (
      document.querySelector('[data-editing=true]') &&
      !window.confirm(t('放弃未保存的修改？', 'Discard unsaved edits?'))
    )
      return;
    api.clear();
    set(id);
  }
  const showProfile = stages.includes(8) ? () => selectPanel(8) : undefined;
  return (
    <div className="s8 matching careers">
      <header>
        <a href="/dashboard">{t('返回个人工作台', 'Personal dashboard')}</a>
        <h1>{t('求职与招聘', 'Careers and hiring')}</h1>
        <p>
          {t(
            '求职授权和个人网站分别管理。所有邀请须人工确认，仅限站内。',
            'Your career profile is independent of your website. All proposals require human confirmation and stay in the app.',
          )}
        </p>
      </header>
      {api.paused ? (
        <div>
          <p role="status">
            {t(
              '长时间未操作，已暂停刷新。',
              'Refresh paused due to inactivity.',
            )}
          </p>
          <button disabled={api.busy} onClick={api.resume}>
            {t('重新核对权限', 'Recheck access')}
          </button>
        </div>
      ) : error?.message === 'rechecking' ? (
        <p role="status">{t('正在核对权限…', 'Checking access…')}</p>
      ) : (
        error && (
          <p role="alert">
            {feedback(error, t)}{' '}
            {error.message === '401' ? (
              <a href="/login">{t('重新登录', 'Sign in')}</a>
            ) : (
              <button disabled={api.busy} onClick={api.resume}>
                {t('重新检查', 'Retry')}
              </button>
            )}
          </p>
        )
      )}
      {error && !data ? null : !data ? (
        <p>{t('正在核对权限…', 'Checking access…')}</p>
      ) : !tabs.length ? (
        <p>
          {t('当前账号尚未开放此功能。', 'Not available for this account.')}
        </p>
      ) : (
        <fieldset hidden={!!error} disabled={!!error}>
          {staffPanel && !api.paused && !error && (
            <button
              type="button"
              data-staff-panel={staffPanel.id}
              disabled={api.busy || !!api.pending}
              aria-pressed={staffPanel.id === current}
              onClick={() => selectPanel(staffPanel.id)}
            >
              {staffPanel.title}
            </button>
          )}
          <nav aria-label={t('求职与招聘', 'Careers and hiring')}>
            {tabs.map(([id, zh, en]) => (
              <button
                key={id}
                aria-label={t(zh, en)}
                disabled={api.busy || !!api.pending}
                aria-pressed={id === current}
                onClick={() => selectPanel(id)}
              >
                {t(zh, en)}
                {id === 10 && unread > 0 && (
                  <span
                    data-unread={unread}
                    className="career-count"
                    role="status"
                  >
                    {' '}
                    {unread}
                    <span className="career-visual-label">
                      {t('未读', 'unread')}
                    </span>
                  </span>
                )}
              </button>
            ))}
          </nav>
          <p role="status">
            {api.message}
            {api.contactRef && (
              <>
                {' '}
                · {t('意向回执', 'Request reference')}{' '}
                <code data-contact-ref>{api.contactRef}</code>
              </>
            )}
          </p>
          {(api.storageFailed || api.pending === 'storage-unavailable') && (
            <div role="alert">
              {t(
                '浏览器无法保存核对编号，请先核查业务记录。',
                'Cannot retain a reference in this tab. Check the history first.',
              )}
              {api.pending === 'storage-unavailable' && (
                <button onClick={api.clear}>{t('已知悉', 'Understood')}</button>
              )}
            </div>
          )}
          {api.pending && api.pending !== 'storage-unavailable' && (
            <div role="alert">
              <p>
                {t(
                  '结果未确认。请先查询原请求，切勿重复提交。',
                  'Outcome unknown. Check the original request before submitting again.',
                )}
              </p>
              <button
                disabled={api.busy}
                onClick={() => api.run({ op: 'receipt' })}
              >
                {t('只读核对结果', 'Check receipt')}
              </button>
              <button disabled={api.busy} onClick={api.clear}>
                {t('关闭核对并查看现状', 'Close and inspect current state')}
              </button>
            </div>
          )}
          <fieldset
            disabled={api.busy || !!api.pending}
            className="career-panel"
          >
            <legend>
              {tabs.map(([id, zh, en]) => (current === id ? t(zh, en) : null))}
            </legend>
            {current === 8 && <Profile api={api} />}
            {current === 9 && (
              <Organizations api={api} stages={stages} duty={data.duty} />
            )}
            {current === 10 && (
              <Mail
                api={api}
                showProfile={showProfile}
                allowReport={stages.includes(13)}
              />
            )}
            {current === 11 && stages.includes(8) && (
              <JobEditor api={api} showProfile={showProfile} />
            )}
            {current === 13 && (
              <Support
                api={api}
                duty={data.duty}
                canHold={stages.includes(9) && stages.includes(10)}
              />
            )}
          </fieldset>
        </fieldset>
      )}
    </div>
  );
}
