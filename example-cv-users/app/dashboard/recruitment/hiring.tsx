'use client';
import { useEffect, useRef, useState } from 'react';
import type { TaskCapacity } from '../../../lib/recruitment/task-capacity';
import { LocalNote, Steps, TaskReport, type Detail } from './task-report';
import { type Criteria, valid, empty } from '../../../lib/matching/model';
import { localProvider } from '../../../lib/agent/model';
import { useRead, type API } from './use-api';
import { FiltersPanel, initialSearch } from './filters';
import { Facts, Picker } from './editor';
import { Narrative } from './disclosure';
import type { Details, PublicLink } from '../../../lib/recruitment/disclosure';
import {PersonalGuidance} from './personal-guidance';
import { Evidence } from '../matching/evidence';
import { useText, feedback } from '../talent/shared';
import { MaterialPanel } from './material-panel';
import { useUnsaved } from '../talent/unsaved';

// V76 has no creation or preparation controls. This presentation policy
// cannot enable either command in the Worker.
const newMeteringPaused = true;

type Job = {
  assistant?: boolean;
  id: string;
  revision: number;
  spec: Criteria;
  title: string;
  updated: string;
};
type Card = {
  assistant?: boolean;
  disclosure: Details;
  website: PublicLink | null;
  updated: string;
  id: string;
  revision: number;
  facts: Criteria;
  saved: boolean;
  contact: boolean;
};
type Task = {
  id: string;
  title: string;
  revision: number;
  state: string;
  job: string;
  basis: number;
  current_job: boolean;
  executed: number;
};
type Ticket = {
  task: string;
  revision: number;
  id: string;
  version: number;
  ticket: string;
  expires: string;
};
type Team = { capacity?: TaskCapacity; api: API; org: string; writable: boolean; stages: number[] };
export function JobEditor({
  materials,
  api,
  org,
  item,
  save,
  showProfile,
}: {
  api: API;
  org?: string;
  item?: Job;
  save?: (id: string) => void;
  showProfile?: () => void;
  materials?: (draft:string,stage:(value:string)=>void)=>React.ReactNode;
}) {
  const t = useText();
  const [materialDraft,stageMaterial] = useState('');
  const [basis] = useState(item?.revision ?? 0);
  const stale = basis !== (item?.revision ?? 0);
  const [title, rename] = useState(item?.title ?? ''),
    [spec, set] = useState(item?.spec ?? empty()),
    [compare, check] = useState<Criteria>();
  const [pending, block] = useState(false),
    [dirty, mark] = useState(false);
  const self = useRead<{ current: Criteria | null;personalGuidance?:boolean }>(
    api,
    compare ? { op: 'compare', spec: compare } : null,
  );
  useUnsaved(!!org && (dirty || pending));
  return (
    <section data-editing={!!org && (dirty || pending)}>
      <h2>
        {org
          ? t('岗位条件', 'Job requirements')
          : t('对照本人授权版本', 'Compare with my current profile')}
      </h2>
      {org && item?.assistant && !stale && <>
        {(dirty||pending)&&<p>{t('请先保存岗位条件，再生成建议。','Save the job criteria before generating suggestions.')}</p>}
        <fieldset disabled={dirty||pending}><MaterialPanel org={org} scope={api.scope} job={item}/></fieldset>
      </>}
      {org && materials && !stale && materials(materialDraft,stageMaterial)}
      {!org && (
        <p>
          {t(
            '对照只使用本人当前授权的展示资料。私人草稿不会参与，也不会产生录用结论。',
            'Comparison uses your currently approved profile. It excludes private drafts and makes no hiring decision.',
          )}
        </p>
      )}
      {org && (
        <label>
          {t('内部岗位名称', 'Internal job title')}
          <input
            name="title"
            maxLength={80}
            value={title}
            onChange={(e) => {
              rename(e.target.value);
              mark(true);
            }}
          />
        </label>
      )}
      <Picker
        job
        value={spec}
        block={(b) => {
          block(b);
          check(undefined);
        }}
        onChange={(v) => {
          set(v);
          mark(true);
          check(undefined);
        }}
      />
      {stale && (
        <p role="alert">
          {t(
            '版本已过期，请重新选择岗位。',
            'Version changed. Select the job again.',
          )}
        </p>
      )}
      {pending && (
        <p>
          {t('请先解析或清空文字条件。', 'Parse or clear the prompt first.')}
        </p>
      )}
      {org ? (
        <button
          disabled={stale || !title.trim() || !valid(spec) || pending || !dirty}
          onClick={async () => {
            const updated = await api.run<{ id: string }>({
              op: 'saveJob',
              org,
              ...(item ? { id: item.id } : {}),
              revision: basis,
              spec,
              title,
            });
            if (updated) {
              mark(false);
              save?.(updated.id);
            }
          }}
        >
          {t('保存岗位', 'Save job')}
        </button>
      ) : (
        <>
          <button
            disabled={!valid(spec) || pending}
            onClick={() => check(spec)}
          >
            {t('开始对照', 'Compare')}
          </button>
          {compare &&
            (self.error ? (
              <p role="alert">{feedback(self.error, t)}</p>
            ) : self.data?.current ? (
              <>
                <Evidence spec={compare} facts={self.data.current} personal />
                {self.data.personalGuidance&&<PersonalGuidance scope={api.scope} spec={compare}
                  facts={self.data.current} key={JSON.stringify([api.scope,compare,self.data.current])}/>}
              </>
            ) : self.data ? (
              <div className="career-guide" data-compare-empty>
                <p>
                  {t(
                    '暂无有效授权版本。请先保存私人草稿，预览展示范围，确认加入后再回来对照。',
                    'No active profile. Save a private draft, preview what you want to share and confirm enrollment before comparing.',
                  )}
                </p>
                {showProfile && (
                  <button type="button" onClick={showProfile}>
                    {t('前往求职资料', 'Go to my profile')}
                  </button>
                )}
              </div>
            ) : (
              <p>{t('读取中…', 'Loading…')}</p>
            ))}
        </>
      )}
    </section>
  );
}
export function Hiring(team: Team) {
  const { api, org, stages, writable } = team,
    t = useText();
  const canJob = stages.includes(11),
    agent = canJob && stages.includes(12) && writable;
  const { data: jobs, error } = useRead<Job[]>(
    api,
    canJob ? { op: 'jobs', org } : null,
  );
  const [entry, newEntry] = useState(0);
  const [id, choose] = useState(''),
    [edit, open] = useState(false),
    [query, filter] = useState('');
  const job = jobs?.find((x) => x.id === id);
  function select(value: string, editing = false) {
    if (
      document.querySelector('[data-editing=true]') &&
      !window.confirm(t('放弃未保存的修改？', 'Discard unsaved changes?'))
    )
      return;
    if (editing) newEntry((n) => n + 1);
    choose(value);
    open(editing);
  }
  return (
    <>
      {error && <p role="alert">{feedback(error, t)}</p>}
      <fieldset disabled={!!error} hidden={!!error}>
        {canJob && (
          <section>
            <h2>{t('团队岗位', 'Team jobs')}</h2>

            <label>
              {t('查找岗位', 'Find a job')}
              <input
                type="search"
                value={query}
                onChange={(e) => filter(e.target.value)}
              />
            </label>
            <div className="s8-row">
              <button onClick={() => select('')}>
                {t('全部可见人才', 'All visible profiles')}
              </button>
              {writable && (
                <button onClick={() => select('', true)}>
                  {t('新建岗位', 'New job')}
                </button>
              )}
              {jobs
                ?.filter((x) =>
                  x.title.toLowerCase().includes(query.trim().toLowerCase()),
                )
                .map((x) => (
                  <button
                    key={x.id}
                    data-job={x.id}
                    aria-pressed={id === x.id}
                    onClick={() => select(x.id)}
                  >
                    {x.title} · v{x.revision} ·{' '}
                    {new Date(x.updated).toLocaleDateString()}
                  </button>
                ))}
            </div>
            {query.trim() &&
              jobs &&
              !jobs.some((x) =>
                x.title.toLowerCase().includes(query.trim().toLowerCase()),
              ) && (
                <p role="status">
                  {t(
                    '没有匹配岗位，请修改名称。',
                    'No matching jobs. Try another title.',
                  )}
                </p>
              )}
            {job && (
              <>
                <Facts data={job.spec} />
                <p>
                  {job.spec.skillMode === 'any'
                    ? t('技能满足任一项', 'Any skill')
                    : t('技能需全部符合', 'All skills')}
                </p>
                {writable && !edit && (
                  <button onClick={() => select(id, true)}>
                    {t('编辑条件', 'Edit criteria')}
                  </button>
                )}
              </>
            )}
          </section>
        )}
        {canJob && edit && writable && (!id || job) ? (
          <JobEditor
            key={(id || 'new') + ':' + entry}
            api={api}
            org={org}
            item={job}
            save={(v) => {
              filter('');
              choose(v);
              open(false);
            }}
          />
        ) : (
          (!id || job) &&
          (!error || !!jobs) && (
            <Search
              key={job?.id ?? 'all'}
              team={team}
              job={job}
              agent={agent}
            />
          )
        )}
      </fieldset>
    </>
  );
}
function Search({
  team,
  job,
  agent,
}: {
  team: Team;
  job?: Job;
  agent: boolean;
}) {
  const { api, org, writable, stages } = team,
    t = useText();
  const resultsStart = useRef<HTMLParagraphElement>(null);
  function changePage(next: number) {
    go(next);
    resultsStart.current?.focus({ preventScroll: true });
    resultsStart.current?.scrollIntoView({
      block: 'start',
      behavior: 'instant',
    });
  }
  const [page, go] = useState(0),
    [saved, starred] = useState(false);
  const [criteria, apply] = useState(initialSearch),
    [dirty, mark] = useState(false);
  const [basis, resetBasis] = useState(job?.revision);
  const [inspect, review] = useState<{ id: string; revision: number }>();
  const [task, select] = useState(''),
    [created, verifyCreated] = useState(false),
    [unavailable, lostAccess] = useState(false),
    [ticket, hold] = useState<Ticket>();
  const tasks = useRead<Task[]>(
    api,
    agent && job ? { op: 'tasks', org } : null,
  );
  const current = tasks.data?.find((x) => x.id === task && x.job === job?.id);
  const { data, error } = useRead<{ items: Card[]; more: boolean }>(
    api,
    dirty
      ? null
      : inspect
        ? { op: 'inspect', org, ...inspect }
        : job
          ? {
              op: 'match',
              org,
              job: job.id,
              jobRevision: job.revision,
              page,
              saved,
              ...criteria,
            }
          : {
              op: 'browse',
              org,
              page,
              saved,
              filters: criteria.filters,
              sort: criteria.sort,
            },
  );
  const send = stages.includes(10) && writable;
  const [expired, setExpired] = useState(false);
  // Only a newly committed task may be missing from the previous list.
  // If an already visible task disappears, forget its JD and approval.
  if (created && current) verifyCreated(false);
  if (
    task &&
    (!agent ||
      (tasks.data && !tasks.error && !created && !current) ||
      ['401', '403', '404'].includes(tasks.error?.message ?? ''))
  ) {
    select('');
    verifyCreated(false);
    lostAccess(true);
    reset();
  }
  // Preserve only local text on a job revision change. Old search, approval
  // and paging context must be discarded before the next paint.
  if (basis !== job?.revision) {
    resetBasis(job?.revision);
    reset();
    apply(initialSearch());
    go(0);
    mark(false);
  }
  useEffect(() => {
    if (!ticket) return;
    const expires = new Date(ticket.expires).getTime();
    const invalidate = () => {
      if (Date.now() >= expires) {
        hold(undefined);
        setExpired(true);
      }
    };
    const timer = setTimeout(invalidate, Math.max(0, expires - Date.now()) + 5);
    document.addEventListener('visibilitychange', invalidate);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', invalidate);
    };
  }, [ticket]);
  function reset() {
    hold(undefined);
    backToList();
  }
  function backToList() {
    // Keep a prepared approval in memory while browsing this task. It can
    // only be shown on fresh inspection of the exact task and card revisions.
    review(undefined);
    setExpired(false);
  }
  return (
    <>
      {tasks.error && <p role="alert">{feedback(tasks.error, t)}</p>}
      {unavailable && (
        <p role="alert">
          {t(
            '当前无权继续查看该任务。已清除本地任务内容。',
            'You no longer have access to this task. Its local draft was cleared.',
          )}
        </p>
      )}
      <fieldset disabled={!!tasks.error} hidden={!!tasks.error}>
        {job && agent && (
          <Tasks
            key={task}
            team={team}
            job={job}
            waiting={created && !current}
            active={current}
            list={tasks.data}
            error={tasks.error}
            select={(k, isNew = false) => {
              lostAccess(false);
              verifyCreated(isNew);
              select(k);
              reset();
            }}
          />
        )}
        <section>
          <h2>{t('当前授权人才', 'Currently authorized profiles')}</h2>
          <p>
            {t(
              '仅按公开的求职条件对照。未知项请人工核实，不做排名。',
              'Compare disclosed criteria only. Check unknowns manually. No ranking.',
            )}
          </p>
          <div hidden={!!inspect}>
            <FiltersPanel
              key={job?.revision ?? 0}
              job={job?.spec}
              dirty={dirty}
              invalidate={() => {
                mark(true);
                backToList();
              }}
              apply={(v, clear) => {
                backToList();
                apply(v);
                mark(false);
                go(0);
                if (clear) starred(false);
              }}
            />
          </div>
          {!inspect && (
            <label>
              <input
                type="checkbox"
                checked={saved}
                onChange={(e) => {
                  starred(e.target.checked);
                  go(0);
                }}
              />
              {t('仅收藏', 'Saved only')}
            </label>
          )}
          {inspect && (
            <button onClick={backToList}>{t('返回列表', 'Back to list')}</button>
          )}
          {!inspect && !dirty && (
            <p ref={resultsStart} data-results-start tabIndex={-1}>
              {t('人才列表', 'Results')} ·{' '}
              {t('第 ' + (page + 1) + ' 页', 'Page ' + (page + 1))}
            </p>
          )}
          {dirty ? (
            <p role="status">
              {t('筛选条件有改动，请先应用。', 'Apply your updated filters.')}
            </p>
          ) : error ? (
            <p role="alert">{feedback(error, t)}</p>
          ) : !data ? (
            <p>{t('核对最新授权…', 'Checking consent…')}</p>
          ) : (
            <>
              {!inspect && (
                <p role="status">
                  {t('本页结果', 'On this page')} · {data.items.length} ·{' '}
                  {data.more
                    ? t('还有下一页', 'More results')
                    : t('已到末页', 'Last page')}
                </p>
              )}
              {!data.items.length && (
                <p>
                  {t(
                    '没有可见结果，或授权已失效。',
                    'No visible results or consent has expired.',
                  )}
                </p>
              )}
              {data.items.map((card) => {
                const ref = { org, id: card.id, revision: card.revision };
                const approved =
                  ticket &&
                  current &&
                  ticket.task === current.id &&
                  ticket.revision === current.revision &&
                  ticket.version === card.revision &&
                  ticket.id === card.id;
                return (
                  <article
                    key={card.id}
                    className={inspect ? 's8-card' : 's8-card career-list-card'}
                    data-person={card.id}
                  >
                    <h3>
                      {card.disclosure.name ||
                        t('匿名人才', 'Anonymous profile')}{' '}
                      · {card.id.slice(0, 8)}
                    </h3>
                    <Facts data={card.facts} />
                    {inspect && writable && card.assistant &&
                      <MaterialPanel org={org} scope={api.scope} job={job} card={card}/>}
                    <Narrative
                      data={card.disclosure}
                      website={card.website}
                      card
                    />
                    <small>
                      {t('确认于', 'Approved')} ·{' '}
                      {new Date(card.updated).toLocaleString()}
                    </small>
                    {job && (
                      <details open={!!inspect}>
                        <summary>{t('逐项依据', 'Evidence')}</summary>
                        <Evidence spec={job.spec} facts={card.facts} />
                      </details>
                    )}
                    <p>
                      {!card.contact
                        ? t('当前不可联系', 'Contact unavailable')
                        : task && newMeteringPaused && !approved
                          ? t('此任务暂不能申请新的联系确认。', 'New contact approvals are unavailable for this task.')
                          : t('可申请站内联系', 'In-app proposal available')}
                    </p>
                    {!inspect && (
                      <button
                        onClick={() =>
                          review({ id: card.id, revision: card.revision })
                        }
                      >
                        {t('单独复核', 'Review individually')}
                      </button>
                    )}
                    {writable && (
                      <button
                        onClick={() =>
                          api.run(
                            card.saved
                              ? { op: 'unstar', id: card.id, org }
                              : { op: 'star', ...ref },
                          )
                        }
                      >
                        {card.saved
                          ? t('取消收藏', 'Remove bookmark')
                          : t('收藏', 'Bookmark')}
                      </button>
                    )}
                    {inspect &&
                      send &&
                      current?.state === 'active' &&
                      current.current_job &&
                      job &&
                      card.contact && (
                        <LocalNote
                          key={current.id + ':' + card.id + ':' + card.revision}
                          goal={current.title}
                          spec={job.spec}
                        />
                      )}
                    {expired && inspect && (
                      <p role="status">
                        {t(
                          '本次确认已过期。请重新复核。',
                          'This approval expired. Review the profile again.',
                        )}
                      </p>
                    )}
                    {inspect &&
                      send &&
                      card.contact &&
                      (!task ? (
                        <button
                          onClick={() => {
                            if (
                              window.confirm(
                                t(
                                  '确认向当前人才发起一次站内意向？',
                                  'Create one in-app proposal for this profile?',
                                ),
                              )
                            )
                              void api.run({
                                op: 'propose',
                                human: true,
                                ...ref,
                              });
                          }}
                        >
                          {t('发起站内意向', 'Propose contact')}
                        </button>
                      ) : (
                        current?.state === 'active' &&
                        current.current_job && (
                          <>
                            {approved ? (
                              <>
                                <p>
                                  {t('本次确认截止', 'Approval expires')} ·{' '}
                                  {new Date(ticket.expires).toLocaleString()}
                                </p>
                                <button
                                  disabled={!team.capacity?.execute}
                                  onClick={() => {
                                    if (
                                      window.confirm(
                                        t(
                                          '确认此次对象与依据，发起一次站内意向？',
                                          'Confirm this recipient and send one in-app proposal?',
                                        ),
                                      )
                                    )
                                      void api
                                        .run({
                                          op: 'execute',
                                          org,
                                          task,
                                          revision: ticket.revision,
                                          ticket: ticket.ticket,
                                          id: card.id,
                                          version: card.revision,
                                          human: true,
                                        })
                                        .then(() => hold(undefined));
                                  }}
                                >
                                  {t(
                                    '最终人工确认',
                                    'Final human confirmation',
                                  )}
                                </button>
                              </>
                            ) : !newMeteringPaused && (
                              <button
                                disabled={!team.capacity?.prepare}
                                onClick={async () => {
                                  if (
                                    !window.confirm(
                                      t(
                                        '已逐项复核？下一步仍需单独确认。',
                                        'Evidence checked? One further confirmation is required.',
                                      ),
                                    )
                                  )
                                    return;
                                  const receipt = await api.run<Ticket>({
                                    op: 'arm',
                                    org,
                                    task,
                                    revision: current.revision,
                                    id: card.id,
                                    version: card.revision,
                                    human: true,
                                  });
                                  if (receipt) setExpired(false);
                                  if (receipt)
                                    hold({
                                      ...receipt,
                                      id: card.id,
                                      version: card.revision,
                                    });
                                }}
                              >
                                {t(
                                  '确认复核并申请执行票',
                                  'Confirm review and prepare approval',
                                )}
                              </button>
                            )}
                          </>
                        )
                      ))}
                  </article>
                );
              })}
              {!inspect && (
                <div className="s8-row">
                  <button disabled={!page} onClick={() => changePage(page - 1)}>
                    {t('上一页', 'Previous')}
                  </button>
                  {page + 1}
                  <button
                    disabled={!data.more}
                    onClick={() => changePage(page + 1)}
                  >
                    {t('下一页', 'Next')}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </fieldset>
    </>
  );
}
function Tasks({
  team,
  job,
  list,
  active,
  waiting,
  select,
  error,
}: {
  team: Team;
  job: Job;
  list?: Task[];
  active?: Task;
  waiting: boolean;
  select: (k: string, isNew?: boolean) => void;
  error?: Error;
}) {
  const { api, org } = team,
    t = useText();
  const [edits, set] = useState<{
    id?: string;
    revision?: number;
    text: string;
    jobRevision: number;
  }>();
  const edit = edits?.text;
  const [custom, rename] = useState<{ title: string; jobRevision: number }>();
  const taskName = custom?.title ?? job.title;
  const creationRecorded = api.reconciledTask === org + '/' + job.id;
  const stale =
    (!!edits &&
      (edits.id !== active?.id ||
        edits.revision !== active?.revision ||
        edits.jobRevision !== job.revision)) ||
    (!!custom && custom.jobRevision !== job.revision);
  const detail = useRead<Detail>(
    api,
    active
      ? { op: 'taskDetail', org, task: active.id, revision: active.revision }
      : null,
  );
  const generated = localProvider.describe({
    goal: taskName,
    spec: job.spec,
    locale: t('zh', 'en') as 'zh' | 'en',
  });
  const jd = edit ?? detail.data?.jd ?? generated;
  const states: Record<string, [string, string]> = {
    draft: ['待确认', 'Draft'],
    active: ['执行中', 'Active'],
    paused: ['已暂停', 'Paused'],
    cancelled: ['已取消', 'Cancelled'],
  };
  function switchTo(k: string) {
    if (dirty && !window.confirm(t('放弃 JD 修改？', 'Discard JD edits?')))
      return;
    set(undefined);
    rename(undefined);
    api.acknowledgeTask();
    select(k);
  }
  const args = active
    ? { org, task: active.id, revision: active.revision }
    : null;
  const dirty = edit !== undefined || (!active && taskName !== job.title);
  useUnsaved(dirty);
  return (
    <section data-editing={dirty}>
      {stale && (
        <p role="alert">
          {t(
            '任务版本已更改。请保留本地修改，再次选择任务。',
            'Task changed. Copy your edits and reselect it.',
          )}
        </p>
      )}
      <h2>{t('招聘助手', 'Recruiting assistant')}</h2>
      <p>
        {t(
          '选择已有任务可查看其状态和操作记录。',
          'Select an existing task to see its status and history.',
        )}
      </p>
      {error && <p role="alert">{feedback(error, t)}</p>}
      {waiting && (
        <p role="status">
          {t(
            '正在核对刚才的任务，请勿重复创建。',
            'Checking the selected task. Do not create it again.',
          )}
        </p>
      )}
      {!active && creationRecorded && (
        <p role="status">
          {t(
            '已核对创建回执。请在列表中选择原任务。',
            'Creation confirmed. Select the original task in the list.',
          )}
        </p>
      )}
      {active && (
        <button disabled={waiting} onClick={() => switchTo('')}>
          {t('返回岗位', 'Back to job')}
        </button>
      )}
      {list
        ?.filter((x) => x.job === job.id)
        .map((x) => (
          <button
            key={x.id}
            aria-pressed={x.id === active?.id}
            onClick={() => switchTo(x.id)}
          >
            {x.title} · {t(...states[x.state])} · v{x.revision}
            {!x.current_job && t(' · 岗位已更新', ' · Job changed')}
          </button>
        ))}
      {!newMeteringPaused && !active && !waiting && (
        <label>
          {t('内部任务名称', 'Internal task name')}
          <input
            name="task-name"
            maxLength={120}
            value={taskName}
            readOnly={stale}
            onChange={(e) =>
              rename({ title: e.target.value, jobRevision: job.revision })
            }
          />
        </label>
      )}
      {!newMeteringPaused && <Steps
        index={
          !active
            ? 0
            : active.state === 'draft'
              ? 1
              : active.state === 'cancelled'
                ? -1
                : active.executed
                  ? 4
                  : 2
        }
      />}
      {active && !active.current_job && (
        <p role="alert">
          {t(
            '岗位已更新。旧任务只可查看、暂停或取消。',
            'Job changed. Only review, pause or cancel the old task.',
          )}
        </p>
      )}
      {detail.data && <TaskReport detail={detail.data} />}
      {detail.error && <p role="alert">{feedback(detail.error, t)}</p>}
      {(stale ||
        (!active && !waiting) ||
        (active?.current_job && active.state === 'draft' && detail.data)) && (
        <label>
          {!active && newMeteringPaused
            ? t('职位说明预览（本地规则生成，仅供复制）', 'Job description preview (rule-based, copy only)')
            : t('职位说明', 'Job description')}
          <textarea
            rows={6}
            value={jd}
            readOnly={stale || (!active && newMeteringPaused)}
            maxLength={4000}
            onChange={(e) =>
              set({
                id: active?.id,
                revision: active?.revision,
                text: e.target.value,
                jobRevision: job.revision,
              })
            }
          />
        </label>
      )}
      {waiting || (!active && newMeteringPaused) ? null : !active ? (
        <button
          disabled={!team.capacity?.create || creationRecorded || stale || !jd.trim() || !taskName.trim()}
          onClick={async () => {
            const r = await api.run<{ task: string }>({
              op: 'newTask',
              org,
              job: job.id,
              jobRevision: job.revision,
              title: taskName,
              jd,
            });
            if (r) {
              set(undefined);
              rename(undefined);
              select(r.task, true);
            }
          }}
        >
          {t('创建任务草稿', 'Create task draft')}
        </button>
      ) : (
        args && (
          <>
            <p>
              {t('已发起意向', 'Proposals')} · {active.executed}
            </p>
            {active.current_job && active.state === 'draft' && detail.data && (
              <>
                <button
                  disabled={stale || !jd.trim() || edit === undefined}
                  onClick={async () => {
                    if (await api.run({ op: 'editTask', ...args, jd }))
                      set(undefined);
                  }}
                >
                  {t('保存说明', 'Save description')}
                </button>
                <button
                  disabled={!team.capacity?.activate || edit !== undefined}
                  onClick={() => {
                    if (
                      window.confirm(
                        t(
                          '已人工核对条件及说明，确认启动？',
                          'Approve these criteria and the JD?',
                        ),
                      )
                    )
                      void api.run({ op: 'activate', ...args, human: true });
                  }}
                >
                  {t('确认启动', 'Approve and activate')}
                </button>
              </>
            )}
            {active.state === 'active' && (
              <button onClick={() => api.run({ op: 'stopTask', ...args })}>
                {t('暂停任务', 'Pause')}
              </button>
            )}
            {active.current_job && active.state === 'paused' && (
              <button disabled={!team.capacity?.activate} onClick={() => api.run({ op: 'resumeTask', ...args })}>
                {t('恢复任务', 'Resume')}
              </button>
            )}
            {active.state !== 'cancelled' && (
              <button
                onClick={() => {
                  if (window.confirm(t('确定取消任务？', 'Cancel this task?')))
                    void api.run({ op: 'cancelTask', ...args, human: true });
                }}
              >
                {t('取消任务', 'Cancel task')}
              </button>
            )}
          </>
        )
      )}
    </section>
  );
}
