'use client';
import { useState, useCallback, useSyncExternalStore } from 'react';
import { taskCapacity } from '../../../../lib/recruitment/task-capacity';
import { useText } from '../../talent/shared';
import { CompanyProfile } from '../team';
import { Sent } from '../communication';
import { RetainedTasks } from './retained';
import { Hiring } from '../hiring';
import { type API, useRead, isTransientReadError } from '../use-api';
import { CompanyForm, RosterPanel } from './organization';
import {
  canOpen,
  capacity,
  discard,
  roles,
  states,
  type Organization,
  type Panel,
  type Usage,
  type Text,
} from './model';
import type { Cmd } from '../../../../lib/recruitment/contract';

const tabs = {
  home: ['概览', 'Home'],
  jobs: ['岗位', 'Jobs'],
  people: ['找人才', 'Talent'],
  history: ['联系记录', 'History'],
  team: ['团队设置', 'Team'],
} as const;
const hints = {
  draft: [
    '核对企业资料后，提交认证。',
    'Check the details before submitting for verification.',
  ],
  pending: [
    '等待审核结果，无需重复提交。',
    'Review in progress. No need to submit again.',
  ],
  rejected: [
    '请按退回原因修改资料，再提交认证。',
    'Update the details and resubmit for review.',
  ],
  expired: [
    '认证已到期，请核对资料并重新提交。',
    'Verification expired. Review the details and resubmit.',
  ],
  disabled: [
    '企业已停用，无法继续招聘。',
    'Recruiting is closed for this organization.',
  ],
  unavailable: [
    '招聘权限已暂停，请联系平台核查。',
    'Recruiting is on hold. Contact support for review.',
  ],
} as const;
function useExpiry(stamp?: string | null) {
  const deadline = stamp ? Date.parse(stamp) : Infinity;
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!Number.isFinite(deadline)) return () => undefined;
      let timer: ReturnType<typeof setTimeout>;
      const check = () => {
        const left = deadline - Date.now();
        if (left <= 0) {
          notify();
          return;
        }
        timer = setTimeout(check, Math.min(left + 1, 2147483647));
      };
      check();
      return () => clearTimeout(timer);
    },
    [deadline],
  );
  return useSyncExternalStore(
    subscribe,
    () => Date.now() >= deadline,
    () => true,
  );
}

function allowanceText(
  state: ReturnType<typeof capacity>,
  team: Organization,
  t: Text,
) {
  switch (state) {
    case 'readonly':
      return t(
        '只读身份可查看岗位与授权资料，不能发起联系。',
        'View jobs and approved profiles. Contact is disabled for viewers.',
      );
    case 'unknown':
      return team.role === 'owner'
        ? t(
            '暂时无法核对企业额度，稍后重试。',
            'Team capacity is unavailable. Check again later.',
          )
        : t(
            '仅所有者可查看额度。额度尚未核实，请由所有者创建或启动任务并申请确认票。',
            'Only the owner sees usage. Capacity is unverified. Ask the owner to create or activate tasks and prepare approvals.',
          );
    case 'none':
      return t(
        '尚无核准额度。可编辑岗位、查找人才。',
        'No allocation yet. You can manage jobs and find people.',
      );
    case 'expired':
      return t(
        '企业额度已到期，不能新建任务。',
        'The allocation expired. New tasks are unavailable.',
      );
    case 'empty':
      return t(
        '本月额度已用完，不能新建任务或申请新确认。',
        'Monthly units used up. No new tasks or approvals.',
      );
    case 'full':
      return t(
        '活动名额已满，请先暂停其他任务。',
        'All slots are in use. Pause another task before activating.',
      );
    default:
      return '';
  }
}

export function Workspace({
  team,
  api,
  stages,
}: {
  team: Organization;
  api: API;
  stages: number[];
}) {
  const t = useText();
  const [selected, set] = useState<Panel>('home');
  const expired = useExpiry(team.expires);
  const current: Organization =
    expired && team.state === 'approved' ? { ...team, state: 'expired' } : team;
  const { org, role, state, revision } = current;
  const owner = role === 'owner',
    verified = state === 'approved';
  const panel = canOpen(selected, current, stages) ? selected : 'home';
  const writable = role !== 'viewer';
  const agent =
    verified &&
    writable &&
    stages.includes(12) &&
    stages.includes(11) &&
    stages.includes(8);
  const metered = owner && agent && stages.includes(13);
  const usage = useRead<Usage>(api, metered ? { op: 'usage', org } : null);
  const allocationExpired = useExpiry(usage.data?.expires);
  const snapshot = metered && !usage.error ? usage.data : undefined;
  const actions = taskCapacity(snapshot, allocationExpired);
  const cap = capacity(current, snapshot, allocationExpired);
  const waiting = metered && !usage.data && !usage.error;
  const [notice, warn] = useState<'quota' | 'slots'>();
  const available =
    agent && (!owner || !['expired', 'none', 'unknown'].includes(cap));
  // Refreshing a quota read must not unmount the current job, draft or one-time ticket.
  const [assistant, remember] = useState(false);
  // Preserve a ticket that consumed the last unit through final confirmation.
  const showAssistant =
    available && (cap !== 'empty' || (assistant && panel === 'jobs'));
  // A transport failure is not an authoritative quota change. Keep this
  // editor mounted, but hide it until the same team's access is rechecked.
  const interrupted = metered && !!usage.error && isTransientReadError(usage.error);
  if (!interrupted && !waiting && showAssistant !== assistant) remember(showAssistant);
  function change(p: Panel) {
    if (!canOpen(p, current, stages) || p === panel || !discard(t)) return;
    warn(undefined);
    api.clear();
    set(p);
  }
  const tip = waiting
    ? t('正在核对企业额度…', 'Checking team capacity…')
    : allowanceText(cap, current, t);
  async function run<T = Record<string, unknown>>(cmd: Cmd) {
    warn(undefined);
    if (cmd.org !== org) return;
    const live = taskCapacity(snapshot, Date.now());
    if ((cmd.op === 'newTask' && !live.create) ||
        (cmd.op === 'arm' && !live.prepare) ||
        (cmd.op === 'execute' && !live.execute)) {
      warn('quota');
      return;
    }
    if ((cmd.op === 'activate' || cmd.op === 'resumeTask') && !live.activate) {
      warn('slots');
      return;
    }
    return api.run<T>(cmd);
  }
  const jobApi: API = { ...api, run };
  const hasJob = canOpen('jobs', current, stages),
    hasSearch = canOpen('people', current, stages);
  const header = (
    <div className="enterprise-summary">
      <h2>{current.name}</h2>
      <div className="enterprise-meta">
        <span>{t(roles[role][0], roles[role][1])}</span>
        <strong>{t(states[state][0], states[state][1])}</strong>
        <span data-organization-revision={revision}>v{revision}</span>
        {verified && current.expires && (
          <span>
            {t('认证截止', 'Verified until')}{' '}
            {new Date(current.expires).toLocaleDateString()}
          </span>
        )}
      </div>
      {!verified && <p>{t(hints[state][0], hints[state][1])}</p>}
      {current.reason && owner && (
        <p>
          {t('退回原因', 'Reason')} · {current.reason}
        </p>
      )}
      {panel === 'home' && verified && (
        <>
          {hasJob && writable ? (
            <button className="s8-primary" onClick={() => change('jobs')}>
              {t('管理岗位', 'Manage jobs')}
            </button>
          ) : hasSearch ? (
            <button className="s8-primary" onClick={() => change('people')}>
              {t('查找人才', 'Browse profiles')}
            </button>
          ) : (
            <p>{t('人才检索暂未开放。', 'Search is not available.')}</p>
          )}
        </>
      )}
      {panel === 'home' &&
        owner &&
        ['draft', 'expired', 'rejected'].includes(state) && (
          <>
            <button
              className={state === 'draft' ? '' : 's8-primary'}
              onClick={() => change('edit')}
            >
              {state === 'expired'
                ? t('核对资料并续审', 'Review details for renewal')
                : t('修改资料', 'Edit details')}
            </button>
            {state !== 'expired' && (
              <button
                className={state === 'draft' ? 's8-primary' : ''}
                onClick={() => api.run({ op: 'submitOrg', org, revision })}
              >
                {t('提交认证', 'Submit for review')}
              </button>
            )}
          </>
        )}
    </div>
  );
  return (
    <>
      {header}
      <nav aria-label={t('企业功能', 'Organization tools')}>
        {(Object.keys(tabs) as Array<keyof typeof tabs>)
          .filter((id) => canOpen(id, current, stages))
          .map((id) => (
            <button
              key={id}
              data-section={id}
              aria-pressed={
                id === panel ||
                ((panel === 'members' || panel === 'edit') && id === 'team')
              }
              onClick={() => change(id)}
            >
              {t(tabs[id][0], tabs[id][1])}
            </button>
          ))}
      </nav>
      {verified && ['home', 'jobs'].includes(panel) && (
        <div className="enterprise-cap" role="status">
          {agent &&
            owner &&
            usage.data?.provisioned &&
            !allocationExpired &&
            cap !== 'unknown' && (
              <>
                <strong>
                  {t('本月剩余', 'Remaining this month')}{' '}
                  {Math.max(0, usage.data.limit! - usage.data.used)} /{' '}
                  {usage.data.limit}
                </strong>
                <span>
                  {t('活动任务', 'Active tasks')} {usage.data.active} /{' '}
                  {usage.data.slots}
                </span>
                {usage.data.expires && (
                  <span>
                    {t('额度截止', 'Allocation ends')}{' '}
                    {new Date(usage.data.expires).toLocaleDateString()}
                  </span>
                )}
              </>
            )}
          {tip && (agent || !writable) && <span>{tip}</span>}
          {usage.error && (
            <button onClick={api.resume}>{t('重新核对', 'Recheck')}</button>
          )}
        </div>
      )}
      {panel === 'home' && (
        <>
          <CompanyProfile data={current.profile} />
          {current.memberRef && (
            <details>
              <summary>{t('成员编号', 'Membership reference')}</summary>
              <code>{current.memberRef}</code>
            </details>
          )}
        </>
      )}
      {panel === 'team' && (
        <section>
          {canOpen('members', current, stages) && (
            <button className="s8-primary" onClick={() => change('members')}>
              {t('成员与申请', 'Members and requests')}
            </button>
          )}
          {canOpen('edit', current, stages) && (
            <button onClick={() => change('edit')}>
              {t('编辑企业资料', 'Edit organization')}
            </button>
          )}
          <CompanyProfile data={current.profile} />
          {owner && state !== 'disabled' && state !== 'unavailable' && (
            <button
              className="enterprise-danger"
              onClick={() => {
                if (
                  window.confirm(
                    t(
                      '确认停用？成员将失去企业访问权限。',
                      'Disable this organization and remove member access?',
                    ),
                  )
                )
                  void api.run({
                    op: 'disableOrg',
                    org,
                    revision,
                    human: true,
                  });
              }}
            >
              {t('停用企业', 'Disable organization')}
            </button>
          )}
          {!owner && verified && (
            <button
              onClick={() => {
                if (
                  window.confirm(
                    t(
                      '确认退出并失去企业权限？',
                      'Leave and lose organization access?',
                    ),
                  )
                )
                  void api.run({ op: 'leave', org, human: true });
              }}
            >
              {t('退出企业', 'Leave organization')}
            </button>
          )}
        </section>
      )}
      {panel === 'edit' && (
        <CompanyForm api={api} team={current} done={() => set('home')} />
      )}
      {panel === 'members' && <RosterPanel api={api} team={current} />}
      {panel === 'history' && <Sent api={api} org={org} canWrite={writable} />}
      {panel === 'people' && (
        <Hiring
          api={api}
          org={org}
          writable={writable}
          stages={stages.filter((n) => n !== 11 && n !== 12)}
        />
      )}
      {panel === 'jobs' && (
        <>
          {notice && (
            <p role="alert">
              {notice === 'quota'
                ? t(
                    '当前不能消耗新额度，请核对用量。',
                    'No new units available. Check team usage.',
                  )
                : t('请先核对名额和额度。', 'Check slots and capacity first.')}
            </p>
          )}
          <fieldset disabled={waiting || interrupted} hidden={interrupted}>
            {agent && owner && !assistant && (
              <RetainedTasks api={api} org={org} />
            )}
            <Hiring
              api={jobApi}
              capacity={actions}
              org={org}
              writable={writable}
              stages={assistant ? stages : stages.filter((n) => n !== 12)}
            />
          </fieldset>
        </>
      )}
    </>
  );
}
