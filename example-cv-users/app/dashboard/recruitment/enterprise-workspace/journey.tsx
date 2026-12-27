'use client';
import { useEffect, useRef } from 'react';
import { useText } from '../../talent/shared';
import { JobEditor } from '../hiring';
import type { API } from '../use-api';
import type { Organization } from './model';

export function ReviewProgress({ state }: { state: Organization['state'] }) {
  const t = useText();
  if (
    state !== 'draft' &&
    state !== 'pending' &&
    state !== 'rejected' &&
    state !== 'expired'
  )
    return null;
  const step = state === 'pending' ? 1 : 0;
  return (
    <ol
      className="enterprise-steps"
      aria-label={t('认证进度', 'Verification progress')}
    >
      {[
        state === 'expired'
          ? t('续审资料', 'Renewal')
          : state === 'rejected'
            ? t('修改资料', 'Revise')
            : t('企业资料', 'Details'),
        t('提交与审核', 'Review'),
        t('开始招聘', 'Recruit'),
      ].map((label, i) => (
        <li key={i} aria-current={step === i ? 'step' : undefined}>
          <span aria-hidden="true">{i + 1}</span>
          {label}
        </li>
      ))}
    </ol>
  );
}

export function QuickJob({
  api,
  org,
  done,
}: {
  api: API;
  org: string;
  done: (id: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.querySelector<HTMLInputElement>('[name=title]')?.focus();
  }, []);
  return (
    <div ref={root} className="enterprise-job-editor">
      <JobEditor api={api} org={org} save={done} />
    </div>
  );
}

// Keep focus near the job just saved. Selecting a job or opening a task
// remains a deliberate user action. Never synthesize a click on shared UI.
export function JobSaved({ id }: { id: string }) {
  const t = useText();
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    status.current?.focus();
  }, [id]);
  return (
    <p role="status" className="enterprise-notice" ref={status} tabIndex={-1}>
      {t(
        '岗位已保存。选择岗位可查看匹配依据及可用的招聘工具。',
        'Job saved. Select it to review matches and available hiring tools.',
      )}
    </p>
  );
}

export function HiringLinks({ children }: { children: React.ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  const t = useText();
  function jump(selector: string) {
    const target = host.current?.querySelector<HTMLElement>(selector);
    if (!target || target.closest('[hidden]')) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ behavior: 'instant', block: 'start' });
  }
  return (
    <div className="enterprise-hiring" ref={host}>
      <div
        className="enterprise-jumps"
        role="group"
        aria-label={t('页内导航', 'On this page')}
      >
        <button
          type="button"
          data-jump="task"
          onClick={() => jump('[name=task-name]')}
        >
          {t('任务草稿', 'Task draft')}
        </button>
        <button
          type="button"
          data-jump="filters"
          onClick={() => jump('[name=keyword]')}
        >
          {t('前往筛选', 'Go to filters')}
        </button>
        <button
          type="button"
          data-jump="results"
          onClick={() => jump('[data-results-start]')}
        >
          {t('跳至列表', 'Skip to results')}
        </button>
      </div>
      {children}
    </div>
  );
}
