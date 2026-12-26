'use client';
import { useState } from 'react';
import { type Criteria } from '../../../lib/matching/model';
import { localProvider, plan } from '../../../lib/agent/model';
import { safeText } from '../../../lib/recruitment/disclosure';
import { useText } from '../talent/shared';

const events: Record<string, [string, string]> = {
  newTask: ['创建任务', 'Created'],
  editTask: ['保存说明', 'Description edited'],
  activate: ['人工启动', 'Activated'],
  arm: ['人工复核', 'Manually reviewed'],
  execute: ['已确认意向', 'Proposal confirmed'],
  stopTask: ['暂停', 'Paused'],
  resumeTask: ['恢复', 'Resumed'],
  cancelTask: ['取消', 'Cancelled'],
  pending: ['待回应', 'Pending'],
  accepted: ['已接受', 'Accepted'],
  declined: ['已拒绝', 'Declined'],
  ignored: ['已忽略', 'Ignored'],
  cancelled: ['已撤销', 'Withdrawn'],
  expired: ['已过期', 'Expired'],
};
export type Detail = {
  jd: string;
  revision: number;
  executed: number;
  history: { action: string; revision: number; stamp: string }[];
  responses: Record<string, number> | null;
};
export function TaskReport({ detail }: { detail: Detail }) {
  const t = useText();
  return (
    <details className="career-group">
      <summary>{t('任务报告与操作记录', 'Task report and history')}</summary>
      <p>{t('当前保存的职位说明', 'Saved job description')}</p>
      <p className="career-copy">{detail.jd}</p>
      {detail.responses && (
        <div className="s8-row">
          {Object.entries(detail.responses).map(([key, n]) => (
            <span key={key} className="s8-tag">
              {t(...events[key])} · {n}
            </span>
          ))}
        </div>
      )}
      <h3>{t('最近 20 次操作', 'Last 20 actions')}</h3>
      <ol>
        {detail.history.map((x) => (
          <li key={x.revision}>
            v{x.revision} · {t(...events[x.action])} ·{' '}
            <time dateTime={x.stamp}>{new Date(x.stamp).toLocaleString()}</time>
          </li>
        ))}
      </ol>
    </details>
  );
}
export function Steps({ index }: { index: number }) {
  const t = useText();
  return (
    <ol className="career-progress">
      {plan.map(([zh, en], i) => (
        <li key={i} aria-current={i === index ? 'step' : undefined}>
          {t(zh, en)}
        </li>
      ))}
    </ol>
  );
}
export function LocalNote({ goal, spec }: { goal: string; spec: Criteria }) {
  const t = useText();
  const [copy, change] = useState<string>();
  const value =
    copy ??
    localProvider.invite({ goal, spec, locale: t('zh', 'en') as 'zh' | 'en' });
  return (
    <details className="career-group">
      <summary>{t('邀请措辞草稿', 'Draft invitation wording')}</summary>
      <p>
        {t(
          '仅供本次复核参考。切换对象或离开即清除，内容不会保存、发送或附带到意向中。',
          'For this review only. Switching profiles or leaving clears the text. It is never saved or sent with a proposal.',
        )}
      </p>
      <label>
        {t('本地草稿', 'Local draft')}
        <textarea
          name="local-note"
          value={value}
          maxLength={600}
          onChange={(e) => change(e.target.value)}
        />
      </label>
      {!safeText(value) && (
        <p role="alert">
          {t(
            '请勿输入联系方式或外部链接。',
            'Do not include contact details or external links.',
          )}
        </p>
      )}
      <button disabled={copy === undefined} onClick={() => change(undefined)}>
        {t('恢复建议措辞', 'Reset draft')}
      </button>
    </details>
  );
}
