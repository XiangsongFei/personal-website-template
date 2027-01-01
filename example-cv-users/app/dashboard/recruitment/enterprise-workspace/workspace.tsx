'use client';
import { useState, useCallback, useSyncExternalStore } from 'react';
import { validTaskAccess, type TaskAccess } from '../../../../lib/recruitment/task-access';
import { taskCapacity } from '../../../../lib/recruitment/task-capacity';
import { useText } from '../../talent/shared';
import {OrganizationRail} from './rail';
import {DashboardIcon as Icon} from '../../../_components/workspace-frame';
import {CompanyEditor,companyGroups} from '../company';
import {useContext} from 'react';
import {EnterprisePreview} from './preview';
import {SiteStatus} from './site-status';
import {Overview} from './overview';
import { CapacityPanel } from './capacity-panel';
import { CompanyProfile } from '../team';
import { Sent } from '../communication';
import { RetainedTasks } from './retained';
import { ReviewProgress, QuickJob, JobSaved, HiringLinks } from './journey';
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
} from './model';
import type { Cmd } from '../../../../lib/recruitment/contract';

const updated = {
  home: ['企业概览', 'Overview'],
  website: ['企业官网', 'Website'],
  jobs: ['岗位管理', 'Jobs'],
  people: ['人才管理', 'Talent'],
  history: ['招聘意向', 'Requests'],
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

export function Workspace({
  navigationReady,
  memberRead,
  page=0,
  team,
  api,
  stages,
}: {
  navigationReady:boolean;
  memberRead: boolean;
  page?: number;
  team: Organization;
  api: API;
  stages: number[];
}) {
  const t = useText();
  const preview=useContext(EnterprisePreview);
  const tabs=preview?updated:{
    ...updated,home:['概览','Home'],jobs:['岗位','Jobs'],people:['找人才','Talent'],history:['联系记录','History'],
  } as const;
  const [savedJob, saved] = useState('');
  const [start,selectStart]=useState<keyof typeof companyGroups>('identity');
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
  const allocationExpired = useExpiry(
    typeof usage.data?.expires === 'string' ? usage.data.expires : null,
  );
  const snapshot = metered && !usage.error ? usage.data : undefined;
  // Key every read to the selected organization and its membership revision.
  // A denied ledger is never used as a proxy for member eligibility.
  const isMember = memberRead && agent && stages.includes(13) && (role === 'admin' || role === 'hr')
    && (panel === 'home' || panel === 'jobs');
  const access = useRead<TaskAccess>(api, isMember ? { op: 'taskAccess', org, revision } : null);
  const verifiedAccess = isMember && !access.error && validTaskAccess(access.data)
    ? access.data : undefined;
  const expiredRead = useExpiry(verifiedAccess?.validUntil);
  const member = expiredRead ? undefined : verifiedAccess;
  // If a rollout stops after arm, only a still-held, matching ticket can
  // reach execute. It has already been charged. The signed RPC rechecks it.
  const finishTicket = !memberRead && agent && !owner && stages.includes(10);
  const actions = member ?? {
    ...taskCapacity(snapshot, allocationExpired),
    ...(finishTicket ? { execute: true } : {}),
  };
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
  const interrupted =
    metered && !!usage.error && isTransientReadError(usage.error);
  if (!interrupted && !waiting && showAssistant !== assistant)
    remember(showAssistant);
  function change(p: Panel,section:keyof typeof companyGroups='identity') {
    if (!canOpen(p, current, stages) || p === panel || !discard(t)) return;
    warn(undefined);
    api.clear();
    saved('');
    selectStart(section);
    set(p);
  }
  async function run<T = Record<string, unknown>>(cmd: Cmd) {
    warn(undefined);
    if (cmd.org !== org || ['newTask', 'arm'].includes(cmd.op)) return;
    // A browser confirmation can remain open beyond verification expiry.
    if (!current.expires || Date.parse(current.expires) <= Date.now()) {
      api.resume();
      return;
    }
    const live = member && Date.parse(member.validUntil) > Date.now()
      ? member : taskCapacity(snapshot, Date.now());
    if (
      (cmd.op === 'newTask' && !live.create) ||
      (cmd.op === 'arm' && !live.prepare) ||
      (cmd.op === 'execute' && !live.execute && !finishTicket)
    ) {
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
  const denial = isMember && access.error && ['401', '403'].includes(access.error.message)
    ? access.error : usage.error;
  if (denial && ['401', '403', '404'].includes(denial.message)) {
    return (
      <div role="alert" className="enterprise-notice">
        {denial.message === '401' ? (
          <a href="/login">
            {t('登录已过期，请重新登录。', 'Session expired. Sign in again.')}
          </a>
        ) : (
          <>
            <p>
              {t(
                '无法确认当前企业权限，已隐藏内容。',
                'Unable to verify access. Team content is hidden.',
              )}
            </p>
            <button onClick={api.resume}>
              {t('重新核对', 'Recheck access')}
            </button>
          </>
        )}
      </div>
    );
  }
  const site=canOpen('website',current,stages);
  const hasJob = canOpen('jobs', current, stages),
    hasSearch = canOpen('people', current, stages);
  if(panel==='website')return <section className="enterprise-site-editor">
    <button type="button" onClick={()=>change('home')}>← {team.name} · {t('企业概览','Overview')}</button>
    <CompanyEditor initialPanel={start} scope={api.scope} page={page} org={org} writable={team.companyWritable===true}/>
  </section>;
  const header = (
    <div className="enterprise-summary">
      <h2>{current.name}</h2>
      <div className="enterprise-meta">
        <span>{preview&&role==='viewer'&&team.companyWritable?t('内容编辑','Content editor'):t(roles[role][0], roles[role][1])}</span>
        <strong>{t(states[state][0], states[state][1])}</strong>
        <span data-organization-revision={revision}>v{revision}</span>
        {verified && current.expires && (
          <span>
            {t('认证截止', 'Verified until')}{' '}
            {new Date(current.expires).toLocaleDateString()}
          </span>
        )}
      </div>
      {panel === 'home' && <ReviewProgress state={state} />}
      {!verified && <p>{t(hints[state][0], hints[state][1])}</p>}
      {current.reason && owner && (
        <p>
          {t('退回原因', 'Reason')} · {current.reason}
        </p>
      )}
      {panel === 'home' && verified && (
        <>
          {canOpen('website',current,stages)&&<button className="s8-primary" data-shortcut="website" onClick={()=>change('website')}>
            {team.companyWritable?t('编辑企业官网','Edit company website'):t('预览企业官网','Preview company website')}
          </button>}
          {site&&<button onClick={()=>change('website','versions')}>{t('预览与发布','Preview and publish')}</button>}
          {site&&team.companyWritable&&<button onClick={()=>change('website','media')}>{t('企业素材库','Company media')}</button>}
          {hasJob && writable ? (
            <button className="s8-primary" onClick={() => change('jobs')}>
              {t('管理岗位', 'Manage jobs')}
            </button>
          ) : hasSearch ? (
            <button className="s8-primary" onClick={() => change('people')}>
              {t('查找人才', 'Browse profiles')}
            </button>
          ) : team.companyWritable?null:(
            <p>{t('人才检索暂未开放。', 'Search is not available.')}</p>
          )}
        </>
      )}
      {panel === 'home' &&
        verified &&
        writable &&
        (hasJob || canOpen('members', current, stages)) && (
          <div className="enterprise-shortcuts">
            {canOpen('newJob', current, stages) && (
              <button data-shortcut="newJob" onClick={() => change('newJob')}>
                {t('新建岗位', 'New job')}
              </button>
            )}
            {canOpen('members', current, stages) && (
              <button data-shortcut="members" onClick={() => change('members')}>
                {t('成员与申请', 'Members and requests')}
              </button>
            )}
          </div>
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
  const link=(id:keyof typeof tabs,full=false)=>{
    if(!canOpen(id,current,stages))return null;
    const active=id===panel||id==='jobs'&&panel==='newJob'||id==='team'&&['members','edit'].includes(panel);
    const label=full?updated[id]:tabs[id];
    return <button type="button" key={id} data-section={id} aria-pressed={active}
      className={full?'dashboard-nav-item'+(active?' dashboard-nav-current':''):undefined}
      onClick={()=>change(id)}>{t(label[0],label[1])}</button>
  };
  const navigation=navigationReady&&<OrganizationRail name={current.name}
    compact={<nav aria-label={t('企业功能','Organization tools')}>
      {(Object.keys(tabs) as Array<keyof typeof tabs>).map(id=>link(id))}
    </nav>}>
    <details className="dashboard-nav-group" open>
      <summary><Icon kind="workspace"/><span>{t('工作台','Workspace')}</span><Icon kind="chevron"/></summary>
      {link('home',true)}{link('website',true)}
    </details>
    {site&&<details className="dashboard-nav-group" open>
      <summary><Icon kind="resume"/><span>{t('企业资料','Company profile')}</span><Icon kind="chevron"/></summary>
      {(Object.keys(companyGroups) as Array<keyof typeof companyGroups>)
        .filter(k=>k!=='identity'&&k!=='copy')
        .map(k=><button type="button" key={k} className="dashboard-nav-item" data-editor-section={k}
         onClick={()=>change('website',k)}>{t(companyGroups[k][0],companyGroups[k][1])}</button>)}
    </details>}
    {(hasJob||hasSearch||canOpen('history',current,stages))&&<details className="dashboard-nav-group" open>
      <summary><Icon kind="tools"/><span>{t('招聘管理','Recruiting')}</span><Icon kind="chevron"/></summary>
      {link('jobs',true)}{link('people',true)}{link('history',true)}
    </details>}
    <details className="dashboard-nav-group" open>
    <summary><Icon kind="settings"/><span>{t('企业管理','Organization')}</span><Icon kind="chevron"/></summary>
    {link('team',true)}
    {canOpen('members',current,stages)&&<button className="dashboard-nav-item" type="button" onClick={()=>change('members')}>{t('成员与权限','Members and roles')}</button>}
    {metered&&<a className="dashboard-nav-item" href="#org-usage" onClick={e=>{
      if(panel!=='home'){e.preventDefault();change('home')}
    }}>{t('套餐与用量','Plan and usage')}</a>}
    </details>
  </OrganizationRail>;
  const content=<>
      {header}
      {agent && (panel === 'home' || panel === 'jobs') && <p className="enterprise-notice" role="status" data-task-hold>{t(
        '新建招聘任务和申请联系确认暂未开放。您仍可查看、暂停或取消已有任务。',
        'Creating recruiting tasks and requesting approval to contact candidates are temporarily unavailable. You can still view, pause or cancel existing tasks.',
      )}</p>}
      {navigation}
      {verified && (agent || !writable) && ['home', 'jobs'].includes(panel) && (
        <div id="org-usage"><CapacityPanel
          team={current}
          state={cap}
          usage={snapshot}
          member={member}
          waiting={waiting}
          recheck={usage.error || (isMember && !member && (access.error || expiredRead)) ? api.resume : undefined}
        /></div>
      )}
      {panel === 'home' && (
        <>
          {verified&&current.companySite&&<SiteStatus key={api.scope+org+page} scope={api.scope} org={org} page={page}/>}
          {verified&&<Overview team={current} api={api} stages={stages} open={change}/>}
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
      {api.contactRef &&
        panel !== 'history' &&
        canOpen('history', current, stages) && (
          <button
            className="enterprise-receipt-link"
            onClick={() => change('history')}
          >
            {t('查看联系结果', 'Check contact status')}
          </button>
        )}
      {panel === 'history' && <Sent api={api} org={org} canWrite={writable} />}
      {panel === 'people' && (
        <HiringLinks>
          <Hiring
            api={api}
            org={org}
            writable={writable}
            stages={stages.filter((n) => n !== 11 && n !== 12)}
          />
        </HiringLinks>
      )}
      {panel === 'newJob' && (
        <QuickJob
          api={jobApi}
          org={org}
          done={(id) => {
            saved(id);
            set('jobs');
          }}
        />
      )}
      {panel === 'jobs' && (
        <>
          {savedJob && <JobSaved id={savedJob} />}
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
            <HiringLinks>
              <Hiring
                api={jobApi}
                capacity={{ ...actions, create: false, prepare: false }}
                org={org}
                writable={writable}
                stages={assistant ? stages : stages.filter((n) => n !== 12)}
              />
            </HiringLinks>
          </fieldset>
        </>
      )}
  </>;
  return <div className="ecv-enterprise-content">{content}</div>;
}
