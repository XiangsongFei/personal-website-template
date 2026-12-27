'use client';
import { useState } from 'react';
import { type API, useRead } from '../use-api';
import { TaskReport, type Detail } from '../task-report';
import { feedback, useText } from '../../talent/shared';

const labels = {
  draft: ['待确认', 'Draft'],
  active: ['执行中', 'Active'],
  paused: ['已暂停', 'Paused'],
  cancelled: ['已取消', 'Cancelled'],
} as const;
type Retained = {
  id: string;
  title: string;
  state: keyof typeof labels;
  revision: number;
};

// Read on demand when the full assistant is unavailable. The existing RPC
// permits stopping and cancelling without a current allocation.
export function RetainedTasks({ api, org }: { api: API; org: string }) {
  const t = useText();
  const [open, toggle] = useState(false);
  const [selected, pick] = useState('');
  const tasks = useRead<Retained[]>(api, open ? { op: 'tasks', org } : null);
  const task = tasks.error
    ? undefined
    : tasks.data?.find((x) => x.id === selected);
  const detail = useRead<Detail>(
    api,
    task
      ? { op: 'taskDetail', org, task: task.id, revision: task.revision }
      : null,
  );
  return (
    <details
      className="career-group"
      onToggle={(e) => {
        toggle(e.currentTarget.open);
        if (!e.currentTarget.open) pick('');
      }}
    >
      <summary>
        {t('查看和停止已有任务', 'Review or stop existing tasks')}
      </summary>
      {tasks.error ? (
        <p role="alert">{feedback(tasks.error, t)}</p>
      ) : !tasks.data ? (
        <p role="status">{t('读取中…', 'Loading…')}</p>
      ) : tasks.data.length === 0 ? (
        <p>{t('暂无任务。', 'No tasks.')}</p>
      ) : (
        tasks.data.map((row) => (
          <button
            key={row.id}
            aria-label={
              row.title + ' · ' + t(labels[row.state][0], labels[row.state][1])
            }
            aria-pressed={selected === row.id}
            onClick={() => pick(row.id)}
          >
            {row.title} · {t(labels[row.state][0], labels[row.state][1])}
          </button>
        ))
      )}
      {task && (
        <>
          {detail.error ? (
            <p role="alert">{feedback(detail.error, t)}</p>
          ) : (
            detail.data && <TaskReport detail={detail.data} />
          )}
          {task.state === 'active' && (
            <button
              onClick={() =>
                api.run({
                  op: 'stopTask',
                  org,
                  task: task.id,
                  revision: task.revision,
                })
              }
            >
              {t('暂停任务', 'Pause task')}
            </button>
          )}
          {task.state !== 'cancelled' && (
            <button
              onClick={() => {
                if (window.confirm(t('确定取消任务？', 'Cancel this task?')))
                  void api.run({
                    op: 'cancelTask',
                    org,
                    task: task.id,
                    revision: task.revision,
                    human: true,
                  });
              }}
            >
              {t('取消任务', 'Cancel task')}
            </button>
          )}
        </>
      )}
    </details>
  );
}
