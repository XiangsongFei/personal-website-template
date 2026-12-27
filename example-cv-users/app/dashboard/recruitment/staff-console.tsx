'use client';

import { useCallback, useEffect, useState } from 'react';
import { useUiLocale } from '../../_components/ui-locale';
import { useText } from '../talent/shared';
import { ReviewQueue } from './organizations';
import { OperationsDesk } from './communication';
import { type API, useMutation, useRead } from './use-api';
import {
  allowsStaff,
  type StaffProps,
  useStaffActions,
} from './use-staff-access';
import { useStaffRefresh, useStaffSessionChange } from './staff-sync';
import './staff-console.css';

type Modules = { duty: string | null; stages: number[] };

export function StaffConsole(access: StaffProps) {
  const t = useText();
  const { locale, setLocale } = useUiLocale();
  const [attempt, reset] = useState(0);
  const [available, setAvailable] = useState(true);
  const [changed, setChanged] = useState(false);
  const retry = useCallback(() => reset((n) => n + 1), []);
  const expireSession = useCallback(() => setChanged(true), []);
  useStaffSessionChange(expireSession);
  useEffect(() => {
    function suspend() {
      setAvailable(false);
      // Even a pagehide/pageshow pair in the same render must drop drafts.
      reset((n) => n + 1);
    }
    function restore() {
      setAvailable(navigator.onLine && !document.hidden);
    }
    restore();
    window.addEventListener('pagehide', suspend);
    window.addEventListener('pageshow', restore);
    window.addEventListener('offline', suspend);
    window.addEventListener('online', restore);
    document.addEventListener('visibilitychange', restore);
    return () => {
      window.removeEventListener('pagehide', suspend);
      window.removeEventListener('pageshow', restore);
      window.removeEventListener('offline', suspend);
      window.removeEventListener('online', restore);
      document.removeEventListener('visibilitychange', restore);
    };
  }, []);

  const stage =
    access.duty === 'review' ? 9 : access.duty === 'operations' ? 13 : null;
  const enabled =
    !!access.scope && stage !== null && access.enabled.includes(stage);
  return (
    <main className="dashboard staff-console">
      <div className="s8 matching careers staff-frame">
        <header className="staff-header">
          <span className="staff-wordmark">EXAMPLE_CV</span>
          <div
            role="group"
            aria-label={t('界面语言', 'Interface language')}
            className="staff-language"
          >
            <button
              type="button"
              lang="zh-CN"
              aria-label="中文"
              aria-pressed={locale === 'zh'}
              onClick={() => setLocale('zh')}
            >
              中文
            </button>
            <button
              type="button"
              lang="en"
              aria-label="English"
              aria-pressed={locale === 'en'}
              onClick={() => setLocale('en')}
            >
              English
            </button>
          </div>
          <a href="/account">{t('账户与退出', 'Account & sign out')}</a>
          <a href="/dashboard?personal=1">
            <span aria-hidden="true">←</span>
            {t('返回个人工作台', 'Personal dashboard')}
          </a>
        </header>
        <h1>{t('管理工作台', 'Staff console')}</h1>
        {changed ? (
          <div className="staff-notice" role="alert">
            <p>{t('账户会话已改变，管理内容已清空。', 'Session changed. Staff data has been cleared.')}</p>
            <a href="/dashboard">{t('重新验证身份', 'Check current session')}</a>
          </div>
        ) : !enabled ? (
          <p role="alert">
            {t('此工作台暂未开放。', 'This console is unavailable.')}
          </p>
        ) : !available ? (
          <p role="status">
            {t(
              '已暂停访问。恢复连接并返回此页后将重新核对权限。',
              'Access paused. Return online and reopen this tab to check access again.',
            )}
          </p>
        ) : (
          <StaffSession
            key={JSON.stringify([
              access.scope,
              access.duty,
              access.enabled,
              attempt,
            ])}
            access={access}
            retry={retry}
          />
        )}
      </div>
    </main>
  );
}

function StaffSession({
  access,
  retry,
}: {
  access: StaffProps;
  retry: () => void;
}) {
  const t = useText();
  const [blocked, block] = useState<Error>();
  const epoch = useStaffRefresh();
  const api: API = {
    ...useMutation(access.scope, access.duty),
    staff: { epoch, deny: block },
  };
  const live = useRead<Modules>(api, blocked ? null : { op: 'modules' });
  // Even transient module errors must unmount every case and draft. The
  // ordinary workspace may retain editor context underneath an error.
  if (api.paused)
    return (
      <div className="staff-notice">
        <p role="status">
          {t(
            '因长时间未操作，内容已隐藏。',
            'Content hidden after inactivity.',
          )}
        </p>
        <button type="button" onClick={retry}>
          {t('重新核对权限', 'Recheck access')}
        </button>
      </div>
    );
  const denied = live.data !== undefined && !allowsStaff(live.data, access);
  const failure =
    blocked?.message ||
    live.error?.message ||
    (denied
      ? '403'
      : ['401', '403', '404'].includes(api.failure)
        ? api.failure
        : '');
  if (failure)
    return (
      <div className="staff-notice" role="alert">
        <p>
          {failure === '401'
            ? t(
                '登录已过期，请重新登录。',
                'Your session expired. Sign in again.',
              )
            : failure === '403' || failure === '404'
              ? t(
                  '当前职责或功能范围不支持此工作台。',
                  'Your current role or access settings do not allow this console.',
                )
              : t(
                  '暂时无法确认权限，内容已隐藏。',
                  'Unable to verify access. Content is hidden.',
                )}
        </p>
        {failure === '401' ? (
          <a href="/login">{t('重新登录', 'Sign in')}</a>
        ) : (
          <button type="button" onClick={retry}>
            {t('重新检查', 'Retry')}
          </button>
        )}
      </div>
    );
  if (!live.data)
    return (
      <p role="status">
        {t('正在核对职责和权限…', 'Checking your role and access…')}
      </p>
    );
  const canHold = allowsStaff(live.data, access, 'holdOrg');
  return (
    <Authorized
      key={String(canHold)}
      {...{ api, access, canHold, block, retry }}
    />
  );
}

function Authorized({
  api,
  access,
  canHold,
  block,
  retry,
}: {
  api: API;
  access: StaffProps;
  canHold: boolean;
  block: (reason: Error) => void;
  retry: () => void;
}) {
  const t = useText();
  const staff = useStaffActions(api, access, block);
  const review = access.duty === 'review';
  return (
    <>
      <div className="staff-intro">
        <div className="staff-role">
          <span aria-hidden="true" />
          {review
            ? t('独立审核员', 'Independent reviewer')
            : t('运营人员', 'Operations staff')}
        </div>
        <h2>
          {review
            ? t('企业认证审核', 'Organization review')
            : t('运营工单处理', 'Operations desk')}
        </h2>
        <p>
          {review
            ? t(
                '核对申请资料后独立决定。驳回时请说明需要补充的内容。',
                'Check each application independently. Explain what needs to change if you reject it.',
              )
            : t(
                '核对工单后再处理。提交人可以看到处理说明，请勿填写私人信息。',
                'Check each case first. The reporter can see your response. Leave out personal information.',
              )}
        </p>
      </div>
      <nav aria-label={t('后台导航', 'Staff navigation')} className="staff-nav">
        <a href="#staff-work">
          {review
            ? t('查看待审申请', 'View applications')
            : t('查看工单', 'View cases')}{' '}
          <span aria-hidden="true">↓</span>
        </a>
      </nav>
      <div className="staff-work" id="staff-work" tabIndex={-1}>
        <div role="status">
          {staff.busy ? t('正在核对…', 'Checking…') : api.message}
        </div>
        {api.storageFailed && (
          <p role="alert">
            {t(
              '浏览器无法保存核对编号。请核对处理记录。',
              'This browser could not save the reference. Check the recorded outcome.',
            )}
          </p>
        )}
        {api.pending ? (
          <div className="staff-notice" role="alert">
            <p>
              {t(
                '结果未确认，请先核对原操作，不要重复提交。',
                'Outcome unknown. Check the original action before submitting again.',
              )}
            </p>
            {api.pending !== 'storage-unavailable' && (
              <button
                type="button"
                disabled={staff.busy}
                onClick={() => staff.run({ op: 'receipt' })}
              >
                {t('只读核对结果', 'Check receipt')}
              </button>
            )}
            <button type="button" disabled={staff.busy} onClick={api.clear}>
              {t('关闭核对并查看现状', 'Close and inspect current state')}
            </button>
          </div>
        ) : (
          <fieldset
            disabled={staff.busy}
            aria-busy={staff.busy}
            aria-label={
              review ? t('待审申请', 'Applications') : t('工单处理', 'Cases')
            }
          >
            {review ? (
              <ReviewQueue api={staff} retry={retry} />
            ) : (
              <OperationsDesk api={staff} canHold={canHold} retry={retry} />
            )}
          </fieldset>
        )}
      </div>
    </>
  );
}
