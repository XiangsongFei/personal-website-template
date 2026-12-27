'use client';
import { useUiLocale } from '../../_components/ui-locale';
import { useState } from 'react';
import { feedback, useText } from '../talent/shared';
import { Profile } from './editor';
import { useRead, useMutation } from './use-api';
import { Mail, Support } from './communication';
import { Organizations } from './organizations';
import { JobEditor } from './hiring';
const panels = [
  [8, '求职资料', 'My profile'],
  [10, '站内意向', 'Contact requests'],
  [11, '本人对照', 'Self comparison'],
  [13, '帮助与反馈', 'Help & feedback'],
] as const;
export function Careers({
  scope,
  enabled,
  enterprise = false,
}: {
  enterprise?: boolean;
  scope: string;
  enabled: number[];
}) {
  const t = useText(),
    api = useMutation(scope, undefined, enterprise);
  const { locale, setLocale } = useUiLocale();
  // A fragment may pick a personal panel, never a duty or an organization.
  // No panel is rendered before the signed modules response.
  const [selected, set] = useState(() => {
    if (enterprise || typeof window === 'undefined') return 8;
    return new Map([['#invitations', 10], ['#comparison', 11], ['#help', 13]]).get(location.hash) ?? 8;
  });
  const { data, error } = useRead<{
    stages: number[];
    duty: string | null;
    unread?: number;
  }>(api, { op: 'modules' });
  const stages = data?.stages.filter((v) => enabled.includes(v)) ?? [];
  const tabs = (enterprise
    ? (data?.duty === null ? [[9, '企业工作台', 'Enterprise workspace']] as const : [])
    : panels).filter(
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
    <div className={enterprise ? 's8 matching careers business-hub' : 's8 matching careers job-hub'}>
      <header className="workspace-switch">
        <a href={enterprise || staffPanel ? '/dashboard?personal=1' : '/dashboard'}>
          ← {t('返回个人工作台', 'Personal dashboard')}
        </a>
        {enterprise ? (
          <>
            <div role="group" aria-label={t('界面语言', 'Language')}>
              <button aria-pressed={locale === 'zh'} onClick={() => setLocale('zh')}>中文</button>
              <button aria-pressed={locale === 'en'} onClick={() => setLocale('en')}>English</button>
            </div>
            <a href="/account">{t('账户与退出', 'Account & sign out')}</a>
          </>
        ) : !error && !api.paused && !api.busy && !api.pending && data?.duty === null && stages.includes(9) && (
          <a href="/dashboard/enterprise">{t('企业工作台', 'Enterprise workspace')} →</a>
        )}
      </header>
      <h1>{enterprise ? t('企业工作台', 'Enterprise workspace') : t('求职中心', 'Job search')}</h1>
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
          {staffPanel && !api.paused && !api.busy && !api.pending && !error && (
            <a
              className="dashboard-action"
              data-staff-panel={staffPanel.id}
              href="/dashboard/management"
            >
              {staffPanel.title} →
            </a>
          )}
          {!enterprise && <nav className="personal-tabs" aria-label={t('求职中心', 'Job search')}>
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
          </nav>}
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
            <legend className="career-visual-label">
              {tabs.map(([id, zh, en]) => (current === id ? t(zh, en) : null))}
            </legend>
            {current === 8 && <Profile api={api} invitations={stages.includes(10)} />}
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
              <Support api={api} />
            )}
          </fieldset>
        </fieldset>
      )}
    </div>
  );
}
