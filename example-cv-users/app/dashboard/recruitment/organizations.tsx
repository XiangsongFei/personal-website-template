'use client';
import { QueueFilters, useQueueFilter } from './staff-queue';
import { CompanyProfile, MemberInvites, TeamInbox, companyData } from './team';
import {
  type CompanyData,
  validCompanyData,
} from '../../../lib/recruitment/company';
import { uuid } from '../../../lib/business/protocol.mjs';
import { useState } from 'react';
import { feedback, useText } from '../talent/shared';
import { useRead, type API } from './use-api';
import { Limits, Sent } from './communication';
import { Hiring } from './hiring';
import { useUnsaved } from '../talent/unsaved';
type Company = {
  org: string;
  revision: number;
  name: string;
  state: string;
  role: string;
  reason?: string;
  memberRef?: string;
  profile: CompanyData;
  expires?: string;
};
type Member = { id: string; access: string };
const names: Record<string, [string, string]> = {
  owner: ['所有者', 'Owner'],
  hr: ['招聘人员', 'Recruiter'],
  viewer: ['只读', 'Viewer'],
  admin: ['管理员', 'Administrator'],
  approved: ['已认证', 'Verified'],
  draft: ['草稿', 'Draft'],
  pending: ['待审核', 'In review'],
  unavailable: ['招聘权限暂不可用', 'Recruiting temporarily unavailable'],
  expired: ['认证已到期', 'Verification expired'],
  disabled: ['已停用', 'Disabled'],
  rejected: ['已驳回', 'Rejected'],
};
function useLabels() {
  const t = useText();
  return (k: string) => t(...names[k]);
}
export function ReviewQueue({ api, retry }: { api: API; retry?: () => void }) {
  const t = useText();
  const filter = useQueueFilter();
  const { data, error: readError } = useRead<Application[]>(api, {
    op: 'reviewQueue',
  });
  const valid =
    data === undefined ||
    (Array.isArray(data) &&
      data.every(
        (row) =>
          row &&
          uuid(row.org) &&
          Number.isSafeInteger(row.revision) &&
          row.revision > 0 &&
          typeof row.name === 'string' &&
          validCompanyData(row.profile),
      ));
  const error = valid ? readError : new Error('invalid-queue');
  return (
    <section>
      <h2>{t('独立审核队列', 'Verification queue')}</h2>
      {error ? (
        <p role="alert">
          {api.staff
            ? t(
                '审核队列加载失败，请重新检查。',
                'Applications could not be loaded. Retry to check again.',
              )
            : feedback(error, t)}{' '}
          {retry && (
            <button type="button" onClick={retry}>
              {t('重新检查', 'Retry')}
            </button>
          )}
        </p>
      ) : !data && retry ? (
        <p role="status">{t('正在读取申请…', 'Loading applications…')}</p>
      ) : data?.length === 0 ? (
        <p>{t('暂无待审申请。', 'No pending applications.')}</p>
      ) : (
        data && (
          <>
            {api.staff && (
              <QueueFilters
                filter={filter}
                count={data.filter((o) => filter.matches(o.name)).length}
                total={data.length}
              />
            )}
            {data.map((o) => (
              <ApplicationCard
                key={o.org + ':' + o.revision}
                api={api}
                o={o}
                hidden={!filter.matches(o.name)}
              />
            ))}
          </>
        )
      )}
    </section>
  );
}

// Keep each rejection draft only for the lifetime of that verified revision.
type Application = Pick<Company, 'org' | 'name' | 'revision' | 'profile'>;
function ApplicationCard({
  api,
  o,
  hidden,
}: {
  api: API;
  o: Application;
  hidden: boolean;
}) {
  const t = useText();
  const [reason, edit] = useState('');
  return (
    <article className="s8-card" hidden={hidden}>
      <h3>
        {o.name} · v{o.revision}
      </h3>
      <CompanyProfile data={o.profile} />
      {!api.staff && (
        <p>
          {t(
            '请在核实组织与申请人资格后操作。',
            'Verify the organization and the applicant before deciding.',
          )}
        </p>
      )}
      <label>
        {t('驳回原因', 'Reason for rejection')}
        <textarea
          value={reason}
          maxLength={240}
          onChange={(e) => edit(e.target.value)}
        />
      </label>
      <button
        disabled={!reason.trim()}
        onClick={() => {
          if (window.confirm(t('确认驳回？', 'Reject this application?')))
            void api.run({
              op: 'reject',
              org: o.org,
              revision: o.revision,
              human: true,
              reason,
            });
        }}
      >
        {t('驳回', 'Reject')}
      </button>
      <button
        className={api.staff ? 's8-primary' : undefined}
        onClick={() => {
          if (
            window.confirm(
              t(
                '已独立核实，批准此版本？',
                'Approve this independently verified revision?',
              ),
            )
          )
            void api.run({
              op: 'approve',
              org: o.org,
              revision: o.revision,
              human: true,
            });
        }}
      >
        {t('已核实并批准', 'Verify and approve')}
      </button>
    </article>
  );
}
function Members({ api, team }: { api: API; team: Company }) {
  const t = useText(),
    label = useLabels(),
    { org, revision } = team;
  const { data, error } = useRead<{
    members: Member[];
    applications: string[];
    sent: { id: string; access: string; expires: string; state: string }[];
  }>(api, { op: 'members', org });
  const [roles, set] = useState<Record<string, string>>({});
  function picker(id: string, initial: string) {
    return (
      <label>
        {t('角色', 'Role')}
        <select
          value={roles[id] ?? initial}
          onChange={(e) => set({ ...roles, [id]: e.target.value })}
        >
          {(team.role === 'owner'
            ? ['viewer', 'hr', 'admin']
            : ['viewer', 'hr']
          ).map((r) => (
            <option key={r} value={r}>
              {label(r)}
            </option>
          ))}
        </select>
      </label>
    );
  }
  function decide(
    op: 'admit' | 'changeRole' | 'remove' | 'decline',
    id: string,
    role?: string,
  ) {
    if (
      window.confirm(
        t(
          '已核对申请编号与权限，确认此操作？',
          'Confirm after verifying the reference and role?',
        ),
      )
    )
      void api.run({
        op,
        id,
        org,
        revision,
        human: true,
        ...(role ? { access: role } : {}),
      });
  }
  return (
    <section>
      <h2>{t('成员与申请', 'Team access')}</h2>
      <p>
        {t(
          '企业编号仅用于申请。请独立核对申请人提供的申请编号。',
          'The organization ID is for requests only. Verify the application reference separately.',
        )}
      </p>
      <code>{org}</code>
      {error ? (
        <p role="alert">{feedback(error, t)}</p>
      ) : !data ? (
        <p>{t('核对中…', 'Checking…')}</p>
      ) : (
        <>
          <MemberInvites
            api={api}
            org={org}
            owner={team.role === 'owner'}
            sent={data.sent}
          />
          {!data.applications.length && !data.members.length && (
            <p>
              {t(
                '还没有其他成员或待审批申请。',
                'No other members or outstanding applications.',
              )}
            </p>
          )}
          {data.applications.map((id) => (
            <article key={id} className="s8-card">
              <h3>{t('待审申请', 'Pending request')}</h3>
              <code>{id}</code>
              {picker(id, 'viewer')}
              <button
                onClick={() => decide('admit', id, roles[id] ?? 'viewer')}
              >
                {t('批准加入', 'Admit')}
              </button>
              <button onClick={() => decide('decline', id)}>
                {t('拒绝', 'Decline')}
              </button>
            </article>
          ))}
          {data.members.map(({ id, access }) => (
            <article className="s8-card" key={id}>
              <h3>
                <code>{id}</code> · {label(access)}
              </h3>
              {(access !== 'admin' || team.role === 'owner') && (
                <>
                  {picker(id, access)}
                  <button
                    disabled={!roles[id] || roles[id] === access}
                    onClick={() => decide('changeRole', id, roles[id])}
                  >
                    {t('更新角色', 'Update role')}
                  </button>
                  <button onClick={() => decide('remove', id)}>
                    {t('移除成员', 'Remove member')}
                  </button>
                </>
              )}
            </article>
          ))}
        </>
      )}
    </section>
  );
}
export function Organizations({
  api,
  duty,
  stages,
}: {
  api: API;
  duty: string | null;
  stages: number[];
}) {
  const t = useText(),
    label = useLabels(),
    [selected, select] = useState(''),
    [profile, update] = useState<CompanyData>({}),
    [name, edit] = useState(''),
    [ref, enter] = useState(''),
    [page, go] = useState(0);
  const { data, error } = useRead<Company[]>(api, {
    op: 'organizations',
    page,
  });
  // Keep the selected membership visible if another session inserts an
  // earlier company and it becomes the lookahead row.
  const visible = data?.filter((o, i) => i < 12 || o.org === selected);
  const team = visible?.find((o) => o.org === selected);
  const dirty = !!name || Object.keys(companyData(profile)).length > 0;
  useUnsaved(dirty);
  if (duty === 'review') {
    return <p>{t('请从管理工作台审核企业申请。', 'Review applications in the staff console.')}</p>;
  }
  if (duty === 'operations')
    return (
      <p>
        {t(
          '运营身份不授予企业权限。',
          'Operations does not grant company access.',
        )}
      </p>
    );
  return (
    <>
      {error && <p role="alert">{feedback(error, t)}</p>}
      <fieldset disabled={!!error} hidden={!!error}>
        <label>
          {t('选择企业与身份', 'Organization and role')}
          <select
            data-team
            value={selected}
            onChange={(e) => {
              if (
                document.querySelector('[data-editing=true]') &&
                !window.confirm(
                  t('放弃未保存的修改？', 'Discard unsaved changes?'),
                )
              )
                return;
              edit('');
              update({});
              api.clear();
              select(e.target.value);
            }}
          >
            <option value="">{t('申请企业身份', 'Request access')}</option>
            {visible?.map((o) => (
              <option key={o.org} value={o.org}>
                {o.name} · {label(o.role)}
              </option>
            ))}
          </select>
        </label>
        {(page > 0 || (data?.length ?? 0) > 12) && (
          <div className="s8-row">
            {[-1, 1].map((dir) => (
              <button
                key={dir}
                disabled={dir < 0 ? page === 0 : !data || data.length <= 12}
                onClick={() => {
                  if (
                    document.querySelector('[data-editing=true]') &&
                    !window.confirm(
                      t('放弃未保存的修改？', 'Discard unsaved edits?'),
                    )
                  )
                    return;
                  api.clear();
                  go(page + dir);
                  select('');
                  update({});
                  edit('');
                  enter('');
                }}
              >
                {dir < 0
                  ? t('上一组企业', 'Previous organizations')
                  : t('下一组企业', 'Next organizations')}
              </button>
            ))}
          </div>
        )}
        {!data ? (
          <p>{t('核对中…', 'Checking…')}</p>
        ) : !selected ? (
          <section data-editing={dirty}>
            <h2>{t('企业申请', 'Organization application')}</h2>
            <section className="career-guide" data-application-guide>
              <h3>{t('首次申请企业身份', 'Set up an organization')}</h3>
              <ol>
                <li>
                  {t(
                    '输入企业名称，创建私人草稿。',
                    'Enter the organization name and create a private draft.',
                  )}
                </li>
                <li>
                  {t(
                    '核对资料、保存修改，再点击“提交审核”。',
                    'Review the details, save any edits and select Submit for review.',
                  )}
                </li>
                <li>
                  {t(
                    '在此查看审核状态。通过后才能使用已开放的招聘功能。',
                    'Check the status here. Available recruiting tools require approval.',
                  )}
                </li>
              </ol>
              <details>
                <summary>{t('提交前核对清单', 'Before submitting')}</summary>
                <ul>
                  <li>
                    {t(
                      '核对企业名称。可补充中英文名称、城市、行业和规模。',
                      'Check the name. You can add Chinese and English names, city, industry and size.',
                    )}
                  </li>
                  <li>
                    {t(
                      '可填写企业简介、官网首页和本人招聘职责。请勿填写私人联系方式。',
                      'Optionally add a description, website and your hiring responsibilities. Omit personal contact details.',
                    )}
                  </li>
                </ul>
              </details>
              <p>
                {t(
                  '已有企业？向负责人索取企业编号，在下方申请成为成员。',
                  'Joining an existing organization? Ask its owner for the organization ID and request membership below.',
                )}
              </p>
            </section>
            {stages.includes(12) && <AssistantRequirements />}
            <label>
              {t('企业名称', 'Organization name')}
              <input
                maxLength={90}
                name="org"
                value={name}
                onChange={(e) => edit(e.target.value)}
              />
            </label>
            <CompanyProfile data={profile} edit={update} />
            <button
              disabled={!name.trim() || !validCompanyData(companyData(profile))}
              onClick={async () => {
                const r = await api.run<{ org: string }>({
                  op: 'createOrg',
                  name,
                  profile: companyData(profile),
                });
                if (r) {
                  edit('');
                  update({});
                  go(0);
                  select(r.org);
                }
              }}
            >
              {t('创建企业草稿', 'Create draft')}
            </button>
            <h2>{t('申请成为成员', 'Request membership')}</h2>
            <label>
              {t('企业编号', 'Organization ID')}
              <input value={ref} onChange={(e) => enter(e.target.value)} />
            </label>
            <button
              disabled={!ref.trim()}
              onClick={async () => {
                const r = await api.run<{ application: string }>({
                  op: 'apply',
                  org: ref.trim(),
                });
                if (r) enter('');
              }}
            >
              {t('提交申请', 'Apply')}
            </button>
            <TeamInbox api={api} />
          </section>
        ) : !team ? (
          <p role="alert">
            {page === 0 && data.length <= 12
              ? t(
                  '此企业的访问权限已失效，请重新选择。',
                  'Organization access is no longer available. Select another organization.',
                )
              : t(
                  '企业已移至其他页或访问权限已失效，请重新选择。',
                  'The organization moved to another page or access changed. Select it again.',
                )}
          </p>
        ) : (
          <CompanyView key={team.org} team={team} api={api} stages={stages} />
        )}
      </fieldset>
    </>
  );
}
function CompanyView({
  team,
  api,
  stages,
}: {
  team: Company;
  api: API;
  stages: number[];
}) {
  const t = useText(),
    label = useLabels(),
    { org, revision } = team;
  const [view, set] = useState('overview');
  const [edit, change] = useState<{
    basis: number;
    name: string;
    profile: CompanyData;
  }>();
  useUnsaved(!!edit);
  const owner = team.role === 'owner',
    editable = owner && !['disabled', 'unavailable'].includes(team.state),
    writable = team.role !== 'viewer';
  const tabs = [['overview', t('概览', 'Overview')]];
  if (team.state === 'approved') {
    if (owner || team.role === 'admin')
      tabs.push(['members', t('成员', 'Members')]);
    if (stages.includes(8))
      tabs.push(['search', t('检索与岗位', 'Search & jobs')]);
    if (stages.includes(10) && writable)
      tabs.push(['sent', t('联系记录', 'Contact history')]);
  }
  return (
    <>
      <section className="s8-overview">
        <h2>{team.name}</h2>
        {label(team.role)} · {label(team.state)} · v{revision}
        {team.state === 'approved' &&
          writable &&
          stages.includes(12) &&
          (!stages.includes(11) || !stages.includes(8)) && (
            <p role="status">
              {t(
                '岗位或人才检索暂不可用，招聘助手无法显示。原任务不会自动取消。',
                'Jobs or search are unavailable. The assistant is hidden. Existing tasks are not automatically cancelled.',
              )}
            </p>
          )}
        {stages.includes(12) && view === 'overview' && (
          <AssistantRequirements />
        )}
        {team.memberRef && (
          <p>
            {t('我的成员编号', 'My membership reference')}{' '}
            <code>{team.memberRef}</code>
          </p>
        )}
        {team.state === 'draft' && owner && (
          <p>
            {t(
              '草稿仅本人可见，核对无误后请提交审核。',
              'Review your private draft, then submit it for verification.',
            )}
          </p>
        )}
        {team.state === 'rejected' && owner && (
          <p>
            {t(
              '请按驳回原因修改，保存后再次提交审核。',
              'Address the reason for rejection, save your changes and submit again.',
            )}
          </p>
        )}
        {team.state === 'pending' && (
          <p>
            {t(
              '正在等待独立审核。审核期间无需重复提交。请回到企业概览查看结果，若被驳回可根据原因修改后重新提交。通过后才可检索人才。',
              'Awaiting independent verification. No need to resubmit. Check Overview for the decision. If rejected, review the reason, edit and submit again. Search requires approval.',
            )}
          </p>
        )}
        {team.state === 'unavailable' && (
          <p>
            {t(
              '招聘已暂停。如需核查，请前往服务与反馈。',
              'Recruitment is paused. Request a review in Service & feedback.',
            )}
          </p>
        )}
        {team.expires && (
          <p>
            {t('认证截止', 'Verified until')} ·{' '}
            {new Date(team.expires).toLocaleString()}
          </p>
        )}
        <CompanyProfile data={team.profile} />
        {!owner && team.state !== 'disabled' && (
          <button
            onClick={() => {
              if (
                window.confirm(
                  t(
                    '退出企业后将立即失去权限。继续？',
                    'Leave this organization and lose access immediately?',
                  ),
                )
              )
                void api.run({ op: 'leave', org, human: true });
            }}
          >
            {t('退出此企业', 'Leave organization')}
          </button>
        )}
        {team.reason && (
          <p>
            {t('驳回原因', 'Reason')} · {team.reason}
          </p>
        )}
      </section>
      <nav>
        {tabs.map(([id, name]) => (
          <button
            key={id}
            aria-pressed={view === id}
            onClick={() => {
              if (view === id) return;
              if (
                document.querySelector('[data-editing=true]') &&
                !window.confirm(
                  t('放弃未保存的修改？', 'Discard unsaved changes?'),
                )
              )
                return;
              change(undefined);
              set(id);
            }}
          >
            {name}
          </button>
        ))}
      </nav>
      {view === 'overview' && (
        <>
          {editable && (
            <section data-editing={!!edit}>
              {team.state !== 'pending' && (
                <>
                  <label>
                    {t('企业名称', 'Organization name')}
                    <input
                      maxLength={90}
                      value={edit?.name ?? team.name}
                      onChange={(e) =>
                        change({
                          basis: edit?.basis ?? revision,
                          name: e.target.value,
                          profile: edit?.profile ?? team.profile,
                        })
                      }
                    />
                  </label>
                  <CompanyProfile
                    data={edit?.profile ?? team.profile}
                    edit={(profile) =>
                      change({
                        basis: edit?.basis ?? revision,
                        name: edit?.name ?? team.name,
                        profile,
                      })
                    }
                  />
                  {edit && edit.basis !== revision && (
                    <p role="alert">
                      {t('其他操作已更新此版本。', 'This version has changed.')}
                    </p>
                  )}
                  {edit && (
                    <button onClick={() => change(undefined)}>
                      {t('放弃修改', 'Discard')}
                    </button>
                  )}
                  <button
                    disabled={
                      !edit?.name.trim() ||
                      edit.basis !== revision ||
                      !validCompanyData(companyData(edit.profile))
                    }
                    onClick={async () => {
                      if (
                        edit &&
                        window.confirm(
                          t(
                            '编辑将暂停检索，并需要重新审核。继续？',
                            'Editing suspends search and requires new approval. Continue?',
                          ),
                        ) &&
                        (await api.run({
                          op: 'editOrg',
                          org,
                          revision,
                          name: edit.name,
                          profile: companyData(edit.profile),
                        }))
                      )
                        change(undefined);
                    }}
                  >
                    {t('保存修改', 'Save changes')}
                  </button>
                </>
              )}
              {['draft', 'rejected'].includes(team.state) && (
                <button
                  disabled={!!edit}
                  onClick={() => api.run({ op: 'submitOrg', org, revision })}
                >
                  {t('提交审核', 'Submit for review')}
                </button>
              )}
              <button
                onClick={() => {
                  if (
                    window.confirm(
                      t(
                        '停用后成员将失去企业访问权限。继续？',
                        'Disable access for this organization?',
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
            </section>
          )}
          {team.state === 'approved' && owner && stages.includes(13) && (
            <Limits api={api} org={org} />
          )}
        </>
      )}
      {team.state === 'approved' && (
        <>
          {view === 'members' && (owner || team.role === 'admin') && (
            <Members api={api} team={team} />
          )}
          {view === 'sent' && stages.includes(10) && writable && (
            <Sent api={api} org={org} canWrite={writable} />
          )}
          {view === 'search' && stages.includes(8) && (
            <Hiring api={api} org={org} writable={writable} stages={stages} />
          )}
        </>
      )}
    </>
  );
}

function AssistantRequirements() {
  const t = useText();
  return (
    <details className="career-group" data-assistant-requirements>
      <summary>
        {t('使用招聘助手前', 'Before using the recruiting assistant')}
      </summary>
      <p>
        {t(
          '企业须通过认证。所有者、管理员或招聘人员可在已开放的岗位中使用，成员只读身份不能执行任务。',
          'The organization must be verified. Owners, administrators and recruiters can use available jobs. Viewers cannot run tasks.',
        )}
      </p>
      <p>
        {t(
          '另需有效企业额度和可用任务名额。请向企业所有者核对。认证通过不会自动获得额度。',
          'A separate team allocation and available task slots are required. Check with the owner. Verification does not grant capacity.',
        )}
      </p>
      <p>
        {t(
          '职位说明由本地规则起草。每次站内联系仍需人才许可和人工确认。',
          'Local rules draft the job description. Each in-app request requires candidate consent and human confirmation.',
        )}
      </p>
    </details>
  );
}
