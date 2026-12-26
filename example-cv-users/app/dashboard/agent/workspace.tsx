'use client';
import { useEffect, useRef, useState } from 'react';
import { useLive } from '../matching/live';
import { Evidence } from '../matching/evidence';
import { useUnsaved } from '../talent/unsaved';
import { feedback, useText } from '../talent/shared';
import {
  analysis,
  localProvider,
  plan,
  summarize,
  totals,
  type Stage,
  type Task,
} from '../../../lib/agent/model';
import { statusLabels, type Status } from '../../../lib/notifications/model';
import {
  dimensions,
  labels,
  type Criterion,
  type Job,
  type Organization,
  type Page,
  type Match,
} from '../../../lib/matching/model';
import { useCommand, useResource, type Input } from './client';

const names = {
  DRAFT: ['待确认', 'Draft'],
  ACTIVE: ['进行中', 'Active'],
  PAUSED: ['已暂停', 'Paused'],
  CANCELLED: ['已取消', 'Cancelled'],
};
type Edit = { task: string; revision: number; value: string };
type Run = (data: Input) => Promise<unknown>;
export function Agent({ scope }: { scope: string }) {
  const t = useText();
  const [id, select] = useState('');
  const dirtyRef = useRef(false);
  const { data, error } = useLive<Organization[]>(
    scope,
    { action: 'spaces' },
    0,
    true,
  );
  const teams = data?.filter((x) => x.role !== 'VIEWER');
  return (
    <div className="s8 matching recruiting">
      <header>
        <small>EXAMPLE CV · {t('隔离体验', 'Synthetic rehearsal')}</small>
        <h1>{t('招聘助手', 'Recruiting assistant')}</h1>
        <p>
          {t(
            '本地规则起草。每次联系都由你单独确认，不自动筛除或排序人才。',
            'Local drafting only. You approve each contact individually. No ranking or automated decisions.',
          )}
        </p>
        <div className="s8-row">
          <a href="/dashboard/matching">{t('岗位对照', 'Jobs')}</a>
          <a href="/dashboard/enterprise">{t('企业工作台', 'Enterprise')}</a>
        </div>
      </header>
      {error && <p role="alert">{feedback(error, t)}</p>}
      {!teams ? (
        <p>{t('加载中…', 'Loading…')}</p>
      ) : (
        <>
          <label className="match-mode">
            {t('已认证企业', 'Verified organization')}
            <select
              data-team
              value={id}
              disabled={!!error}
              onChange={(e) => {
                if (
                  !dirtyRef.current ||
                  window.confirm(
                    t('放弃未保存的编辑？', 'Discard unsaved edits?'),
                  )
                )
                  select(e.target.value);
              }}
            >
              <option value="">{t('选择企业', 'Choose')}</option>
              {teams.map((o) => (
                <option key={o.id} value={o.id}>
                  {t(o.profile.zh, o.profile.en)} · {o.role}
                </option>
              ))}
            </select>
          </label>
          {teams.some((x) => x.id === id) ? (
            <Team
              scope={scope}
              org={id}
              key={id}
              dirtyRef={dirtyRef}
              suspended={!!error}
            />
          ) : (
            <p>
              {t(
                '仅当前拥有招聘权限的成员可以操作。',
                'Current recruiting access is required.',
              )}
            </p>
          )}
        </>
      )}
    </div>
  );
}

function Team({
  scope,
  org,
  dirtyRef,
  suspended,
}: {
  scope: string;
  org: string;
  dirtyRef: { current: boolean };
  suspended: boolean;
}) {
  const t = useText();
  const [task, open] = useState(''),
    [goal, setGoal] = useState(''),
    [jobId, setJob] = useState('');
  const { run, busy, pending, message, version, noReceipt, clear } = useCommand(
    scope,
    'agent',
    org,
  );
  // Only locally entered JD text survives transport errors. The team instance
  // is keyed by workspace and org. No profiles or approvals enter this buffer.
  const [buffer, keep] = useState<Edit>();
  const dirty = !!buffer || (!task && !!(goal || jobId));
  useUnsaved(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
    return () => {
      dirtyRef.current = false;
    };
  }, [dirty, dirtyRef]);
  function switchTask(id: string) {
    if (task === id && id) return;
    if (
      dirty &&
      !window.confirm(t('放弃未保存的编辑？', 'Discard unsaved edits?'))
    )
      return;
    keep(undefined);
    open(id);
    setGoal('');
    setJob('');
  }
  const { data: jobs, error: jobError } = useLive<Job[]>(scope, {
    action: 'jobs',
    org,
  });
  const { data: tasks, error } = useResource<Stage[]>(
    scope,
    'agent',
    { op: 'list', org },
    version,
  );
  const { data: current, error: viewError } = useResource<Task>(
    scope,
    'agent',
    task ? { op: 'view', org, task } : null,
    version,
  );
  const job = jobs?.find((x) => x.id === jobId);
  async function apply(fields: Input) {
    const reply = await run({ org, ...fields });
    if (reply?.id) {
      keep(undefined);
      open(reply.id);
    }
  }
  const failure = jobError || error || viewError;
  if (
    buffer &&
    [jobError, error, viewError].some(
      (e) => e && ['401', '403', '404'].includes(e.message),
    )
  )
    keep(undefined);
  const stale = buffer && current && buffer.revision !== current.revision;
  return (
    <>
      <div className="agent-status" role="status">
        {message}
        {failure && <p role="alert">{feedback(failure, t)}</p>}
      </div>
      {pending?.storageUnavailable === true && (
        <p role="alert">
          {t(
            '无法恢复浏览器核对编号，请先检查操作记录。',
            'Cannot restore request id. Check task history first.',
          )}{' '}
          <button onClick={clear}>{t('知道了', 'Understood')}</button>
        </p>
      )}
      {pending && !busy && !pending.storageUnavailable && (
        <button
          data-retry
          onClick={() => apply({ op: 'receipt', request: pending.request })}
        >
          {t('用原请求核对结果', 'Reconcile original request')}
        </button>
      )}
      {noReceipt && (
        <button onClick={clear}>
          {t('关闭核对，查看记录', 'Close lookup and check history')}
        </button>
      )}
      <fieldset disabled={busy || !!pending || suspended} hidden={suspended}>
        <div className="s8-row">
          <button
            data-new
            onClick={() => {
              switchTask('');
            }}
          >
            {t('新任务', 'New task')}
          </button>
          {tasks?.map((x) => (
            <button
              key={x.id}
              data-task={x.id}
              aria-pressed={task === x.id}
              onClick={() => switchTask(x.id)}
            >
              {x.goal} · {t(names[x.state][0], names[x.state][1])}
            </button>
          ))}
        </div>
        {!task ? (
          <section>
            <h2>{t('制定招聘目标', 'Recruiting goal')}</h2>
            <p>
              {t(
                '先选择岗位版本，填写任务名称，再人工核对 JD。仅可检索当前同意展示的资料。',
                'Choose a saved job, name the task and check the JD. Only currently searchable profiles are available.',
              )}
            </p>
            <label>
              {t('任务名称', 'Task name')}
              <input
                name="goal"
                type="text"
                maxLength={120}
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
              />
            </label>
            <label>
              {t('已保存的岗位', 'Saved job')}
              <select
                name="job"
                value={jobId}
                onChange={(e) => setJob(e.target.value)}
              >
                <option value="">
                  {t('选择岗位版本', 'Select job version')}
                </option>
                {jobs?.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.name || j.id.slice(0, 8)} · v{j.revision}
                  </option>
                ))}
              </select>
            </label>
            {!jobs?.length && (
              <a href={'/dashboard/matching?org=' + org}>
                {t('先创建岗位草稿', 'Create a job draft first')}
              </a>
            )}
            {job && (
              <ul>
                {analysis(job.spec, t('zh', 'en') as 'zh' | 'en').map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            )}
            <button
              className="s8-primary"
              data-create
              disabled={!job || !goal.trim()}
              onClick={() =>
                job &&
                apply({
                  op: 'create',
                  goal: goal.trim(),
                  job: job.id,
                  jobRevision: job.revision,
                  jd: localProvider.describe({
                    goal,
                    spec: job.spec,
                    locale: t('zh', 'en') as 'zh' | 'en',
                  }),
                })
              }
            >
              {t('生成 JD 草稿', 'Generate draft JD')}
            </button>
          </section>
        ) : current && !failure && !suspended ? (
          stale ? (
            <section>
              <p role="alert">
                {t(
                  '任务已由其他窗口修改，请复制本地编辑后重新读取。',
                  'Task changed in another window. Copy local edits before reloading.',
                )}
              </p>
              <textarea
                aria-label={t('未保存的 JD', 'Unsaved JD')}
                readOnly
                value={buffer?.value}
              />
              <button onClick={() => keep(undefined)}>
                {t('放弃修改并重新读取', 'Discard edits and reload')}
              </button>
            </section>
          ) : (
            <TaskView
              key={current.id + ':' + current.revision}
              scope={scope}
              item={current}
              org={org}
              apply={apply}
              jd={buffer?.task === current.id ? buffer.value : current.jd}
              edit={(value) =>
                keep(
                  value === current.jd
                    ? undefined
                    : { task: current.id, revision: current.revision, value },
                )
              }
            />
          )
        ) : null}
      </fieldset>
    </>
  );
}
function TaskView({
  scope,
  item,
  org,
  apply,
  jd,
  edit,
}: {
  jd: string;
  edit: (text: string) => void;
  scope: string;
  item: Task;
  org: string;
  apply: Run;
}) {
  const t = useText();
  const [agree, confirm] = useState(false);
  const act = (op: string, args: Input = {}) =>
    apply({ op, task: item.id, revision: item.revision, ...args });
  const active = item.state === 'ACTIVE',
    done = item.state === 'CANCELLED',
    draft = item.state === 'DRAFT';
  const counts = totals(item.progress);

  const step = draft ? 1 : item.proposal ? 3 : item.progress.length ? 4 : 2;
  const actions: Record<string, [string, string]> = {
    create: ['新建', 'Created'],
    edit: ['编辑', 'Edited'],
    confirm: ['确认 JD', 'JD confirmed'],
    pause: ['暂停', 'Paused'],
    resume: ['恢复', 'Resumed'],
    cancel: ['取消', 'Cancelled'],
    prepare: ['待人工确认', 'Approval requested'],
    execute: ['已发起站内意向', 'Proposal created'],
  };
  return (
    <>
      <section className="s8-overview">
        <h2>{item.goal}</h2>
        <strong data-status={item.state}>
          {t(names[item.state][0], names[item.state][1])} · v{item.revision}
        </strong>
        <ol className="steps">
          {plan.map(([zh, en], i) => (
            <li key={i} aria-current={!done && step === i ? 'step' : undefined}>
              {!done && step === i ? <strong>{t(zh, en)}</strong> : t(zh, en)}
            </li>
          ))}
        </ol>
        {!item.spec && (
          <p role="alert">
            {t(
              '岗位已改版，旧依据已失效。请创建新任务。',
              'Job changed. Create a new task for the current revision.',
            )}
          </p>
        )}
        {active && (
          <button data-pause onClick={() => act('pause')}>
            {t('暂停', 'Pause')}
          </button>
        )}
        {item.state === 'PAUSED' && item.spec && (
          <button data-resume onClick={() => act('resume')}>
            {t('恢复', 'Resume')}
          </button>
        )}
        {!done && (
          <button
            data-cancel
            className="s8-danger"
            onClick={() => {
              if (
                window.confirm(
                  t(
                    '取消后不能恢复。已发出的意向请在联系记录中处理。',
                    'Cancel permanently? Manage earlier invitations in contact history.',
                  ),
                )
              )
                void act('cancel', { human: true });
            }}
          >
            {t('取消任务', 'Cancel task')}
          </button>
        )}
      </section>
      {draft && item.spec ? (
        <section>
          <h2>{t('人工核对 JD', 'Review JD')}</h2>
          <label>
            {t(
              '仅限岗位文字，不用于检索',
              'Job copy only. Not used to filter candidates.',
            )}
            <textarea
              name="jd"
              rows={9}
              maxLength={4000}
              value={jd}
              onChange={(e) => {
                edit(e.target.value);
                confirm(false);
              }}
            />
          </label>
          <button
            disabled={jd === item.jd || !jd.trim()}
            data-edit
            onClick={() => act('edit', { jd })}
          >
            {t('保存编辑', 'Save edits')}
          </button>
          <label className="s8-check">
            <input
              name="jdApproval"
              type="checkbox"
              disabled={jd !== item.jd}
              checked={agree}
              onChange={(e) => confirm(e.target.checked)}
            />
            {t(
              '已核对当前 JD 及岗位条件',
              'I reviewed this JD and the job requirements',
            )}
          </label>
          <button
            data-activate
            disabled={!agree || jd !== item.jd}
            onClick={() => act('confirm', { human: true })}
          >
            {t('确认并开始复核', 'Confirm and begin review')}
          </button>
        </section>
      ) : (
        <details>
          <summary>{t('查看 JD', 'View JD')}</summary>
          <p className="s8-description">{item.jd}</p>
        </details>
      )}
      {active && item.spec && (
        <Review scope={scope} org={org} item={item} act={act} />
      )}
      <section>
        <h2>{t('任务报告', 'Task report')}</h2>
        <p>
          {t('操作记录', 'Actions')} · {item.events}
          {' · '}
          {t('已发起意向', 'Proposals')} · {item.progress.length}
        </p>
        <details>
          <summary>{t('最近 20 次操作', 'Last 20 actions')}</summary>
          <ol>
            {item.history.map((row) => (
              <li key={row.revision}>
                v{row.revision} · {t(...actions[row.operation])} ·{' '}
                <time dateTime={row.occurred}>
                  {new Date(row.occurred).toLocaleString()}
                </time>
              </li>
            ))}
          </ol>
        </details>
        <div className="s8-row">
          {Object.entries(counts).map(([state, n]) => (
            <span className="s8-tag" data-count={state} key={state}>
              {t(...statusLabels[state as Status])} · {n}
            </span>
          ))}
        </div>
        {item.progress.map((x) => (
          <p key={x.id}>
            {t('回执短号', 'Receipt')} {x.id.slice(0, 8)} ·{' '}
            {t(...statusLabels[x.state as Status])} ·{' '}
            {new Date(x.created).toLocaleString()}
          </p>
        ))}
        <a href={'/dashboard/notifications?org=' + org}>
          {t('联系记录与撤回', 'Contact history and withdrawal')}
        </a>
      </section>
    </>
  );
}

function Review({
  scope,
  item,
  org,
  act,
}: {
  scope: string;
  item: Task;
  org: string;
  act: (op: string, args?: Input) => Promise<unknown>;
}) {
  const t = useText(),
    locale = t('zh', 'en') as 'zh' | 'en';
  const [page, go] = useState(0),
    [only, filter] = useState<Criterion[]>([]),
    [selection, select] = useState<{ id: string; version: number }>();
  const [text, write] = useState(() =>
    localProvider.invite({ goal: item.goal, spec: item.spec!, locale }),
  );
  const [approve, check] = useState(false);
  const basis = { task: item.id, org, revision: item.revision };
  const query = selection
    ? { ...basis, op: 'inspect', ...selection }
    : { ...basis, op: 'find', page, only };
  const { data, error } = useResource<Page | Match | null>(
    scope,
    'agent',
    item.proposal ? null : query,
  );
  const pending = item.proposal;
  const rows = pending
    ? [pending.card]
    : !data
      ? []
      : 'items' in data
        ? data.items
        : [data];
  const spec = item.spec!;
  const choices: Criterion[] = [...dimensions, 'years'];
  return (
    <section>
      <h2>{t('复核授权资料', 'Review disclosed evidence')}</h2>
      {!pending && !selection && (
        <>
          <p>
            {t(
              '只按明确勾选的条件过滤，未披露信息不代表不符合。',
              'Filter only on selected criteria. Unknown evidence is not a rejection.',
            )}
          </p>
          <div className="s8-row">
            {choices
              .filter((k) =>
                k === 'years' ? spec.years !== null : spec[k].length > 0,
              )
              .map((k) => (
                <label className="s8-check" key={k}>
                  <input
                    type="checkbox"
                    checked={only.includes(k)}
                    onChange={(e) => {
                      go(0);
                      filter(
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
                    : ''}
                </label>
              ))}
          </div>
        </>
      )}
      {selection && !pending && (
        <button onClick={() => select(undefined)}>
          {t('返回列表', 'Back')}
        </button>
      )}
      {error ? (
        <p role="alert">{feedback(error, t)}</p>
      ) : !rows.length ? (
        <p>{t('暂无可见资料', 'No visible records')}</p>
      ) : null}
      <div className="match-results">
        {rows.map((row) => (
          <article key={row.id} className="s8-card" data-profile={row.id}>
            <small>
              {t('人才代号', 'Profile')} · {row.id.slice(0, 8)}
            </small>
            <p>{summarize(spec, row.facts, locale)}</p>
            <details open={!!pending || !!selection}>
              <summary>{t('逐项依据', 'Evidence')}</summary>
              <Evidence spec={spec} facts={row.facts} />
            </details>
            {!selection && !pending && (
              <button
                data-inspect
                onClick={() => {
                  check(false);
                  write(
                    localProvider.invite({
                      goal: item.goal,
                      spec: item.spec!,
                      locale,
                    }),
                  );
                  select({ id: row.id, version: row.revision });
                }}
              >
                {t('人工复核', 'Review')}
              </button>
            )}
            {!row.contact && (
              <small>{t('当前不可联系', 'Contact unavailable')}</small>
            )}
          </article>
        ))}
      </div>
      {data && 'items' in data && !pending && (
        <div className="s8-row">
          <button disabled={!page} onClick={() => go(page - 1)}>
            {t('上一页', 'Previous')}
          </button>
          {page + 1}
          <button disabled={!data.more} onClick={() => go(page + 1)}>
            {t('下一页', 'Next')}
          </button>
        </div>
      )}
      {selection && !pending && rows[0]?.contact && (
        <>
          <label>
            {t('内部邀请文案草稿', 'Internal invitation draft')}
            <textarea
              rows={4}
              name="copy"
              value={text}
              maxLength={600}
              onChange={(e) => write(e.target.value)}
            />
          </label>
          <button
            data-prepare
            disabled={!text.trim()}
            onClick={() => act('prepare', { ...selection, text })}
          >
            {t('锁定草稿供确认', 'Prepare for confirmation')}
          </button>
        </>
      )}
      {pending && (
        <div className="agent-approval">
          <h3>{t('最终人工确认', 'Final human confirmation')}</h3>
          <p>{pending.text}</p>
          <p>
            {t('本次确认截止', 'Approval expires')}{' '}
            <time dateTime={pending.expires}>
              {new Date(pending.expires).toLocaleString()}
            </time>
          </p>
          <p>
            {t(
              '仅发起 S10 模拟站内意向，不发送文案或私人联系方式。',
              'Creates one simulated S10 proposal. Draft text and contact details are not sent.',
            )}
          </p>
          <label className="s8-check">
            <input
              type="checkbox"
              name="human"
              checked={approve}
              onChange={(e) => check(e.target.checked)}
            />
            {t(
              '我已核对本次对象及授权，确认发起',
              'I reviewed this recipient and authorize this action',
            )}
          </label>
          <button
            data-execute
            className="s8-primary"
            disabled={!approve}
            onClick={() =>
              act('execute', { human: true, proposal: pending.id })
            }
          >
            {t('确认发起一次', 'Confirm one proposal')}
          </button>
          <button onClick={() => act('pause')}>
            {t('暂停并废弃本次确认', 'Pause and discard approval')}
          </button>
        </div>
      )}
    </section>
  );
}
