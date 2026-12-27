'use client';
import { ApplicationGuide } from './guidance';
import { useState } from 'react';
import { uuid } from '../../../../lib/business/protocol.mjs';
import {
  type CompanyData,
  validCompanyData,
} from '../../../../lib/recruitment/company';
import { useText, feedback } from '../../talent/shared';
import { useUnsaved } from '../../talent/unsaved';
import { CompanyProfile, companyData, TeamInbox, MemberInvites } from '../team';
import { type API, useRead } from '../use-api';
import { type Organization, roles, type Role, discard } from './model';

export function Entry({
  api,
  created,
  mode,
  set,
}: {
  api: API;
  created: (id: string) => void;
  mode?: 'join' | 'create';
  set: (next: 'join' | 'create' | undefined) => void;
}) {
  const t = useText();

  const [ref, enter] = useState('');
  useUnsaved(!!ref);
  if (!mode)
    return (
      <section className="enterprise-entry">
        <h2>{t('你想如何开始？', 'How would you like to start?')}</h2>
        <p>
          {t(
            '创建企业并申请认证，或使用编号加入已有团队。',
            'Set up an organization or request access to an existing team.',
          )}
        </p>
        <button className="s8-primary" onClick={() => set('create')}>
          {t('创建企业', 'Create organization')}
        </button>
        <button onClick={() => set('join')}>
          {t('加入企业', 'Join organization')}
        </button>
      </section>
    );
  return (
    <>
      <button
        onClick={() => {
          if (discard(t)) {
            enter('');
            set(undefined);
          }
        }}
      >
        <span aria-hidden="true">←</span>{' '}
        {t('重新选择', 'Choose another option')}
      </button>
      {mode === 'create' ? (
        <CompanyForm api={api} done={created} />
      ) : (
        <section data-editing={!!ref}>
          <h2>{t('加入企业', 'Join organization')}</h2>
          <label>
            {t('企业编号', 'Organization ID')}
            <input
              value={ref}
              autoComplete="off"
              onChange={(e) => enter(e.target.value.trim())}
              maxLength={36}
            />
          </label>
          {ref && !uuid(ref) && (
            <p>
              {t(
                '请向所有者索取完整企业编号。',
                'Ask the owner for the full organization ID.',
              )}
            </p>
          )}
          <button
            className="s8-primary"
            disabled={!uuid(ref)}
            onClick={async () => {
              if (await api.run({ op: 'apply', org: ref })) enter('');
            }}
          >
            {t('申请加入', 'Request membership')}
          </button>
          <TeamInbox api={api} />
        </section>
      )}
    </>
  );
}

export function CompanyForm({
  api,
  team,
  done,
}: {
  api: API;
  team?: Organization;
  done: (id: string) => void;
}) {
  const t = useText();
  const [version] = useState(team?.revision);
  const [name, rename] = useState(team?.name ?? ''),
    [fields, edit] = useState<CompanyData>(team?.profile ?? {});
  const dirty =
    name !== (team?.name ?? '') ||
    JSON.stringify(fields) !== JSON.stringify(team?.profile ?? {});
  useUnsaved(dirty);
  const profile = companyData(fields);
  const stale = version !== team?.revision;
  // Expiry is projected from a stored approval. The signed edit operation
  // must return it to draft before a separate submission, even without edits.
  const renewing = team?.state === 'expired';
  const valid =
    !!name.trim() && !/[@\p{Cc}]/u.test(name) && validCompanyData(profile);
  return (
    <section data-editing={dirty}>
      <h2>
        {team
          ? t('编辑企业资料', 'Edit organization')
          : t('创建企业草稿', 'Create a draft')}
      </h2>
      <p>
        {team?.state === 'approved'
          ? t(
              '保存后暂停招聘，需重新提交认证。',
              'Saving suspends recruiting until a new review is approved.',
            )
          : t(
              '先保存草稿，核对后再提交认证。',
              'Save a draft, then check it before submitting for review.',
            )}
      </p>
      <label>
        {t('企业名称', 'Organization name')}
        <input
          name="org"
          maxLength={90}
          value={name}
          onChange={(e) => rename(e.target.value)}
        />
      </label>
      <CompanyProfile data={fields} edit={edit} />
      {dirty && !stale && (
        <p role="status" className="enterprise-unsaved">
          {t('有未保存的修改', 'Unsaved changes')}
        </p>
      )}
      {dirty && !valid && (
        <p role="alert">
          {t(
            '请填写企业名称并核对资料，勿填写私人联系方式。',
            'Check the name and details. Omit personal contact information.',
          )}
        </p>
      )}
      {stale && (
        <p role="alert">
          {t(
            '企业版本已更新，请放弃本次修改后重新核对。',
            'The organization changed. Discard edits and review the new version.',
          )}
        </p>
      )}
      <button
        className="s8-primary"
        disabled={(!dirty && !renewing) || !valid || stale}
        onClick={async () => {
          if (
            team?.state === 'approved' &&
            !window.confirm(
              t(
                '保存后将暂停招聘并重新审核，继续？',
                'Suspend recruiting for a new review?',
              ),
            )
          )
            return;
          if (
            renewing &&
            !window.confirm(
              t(
                '保存为草稿会清除待处理的加入申请和团队邀请。仍需单独提交认证，继续？',
                'Saving a draft clears pending membership requests and team invites. Review must be submitted separately. Continue?',
              ),
            )
          )
            return;
          const result = await api.run<{ org: string }>({
            ...(team
              ? { op: 'editOrg' as const, org: team.org, revision: version }
              : { op: 'createOrg' as const }),
            name: name.trim(),
            profile,
          });
          if (result && uuid(result.org)) done(result.org);
        }}
      >
        {renewing
          ? t('保存为待提交草稿', 'Save renewal draft')
          : team
            ? t('保存修改', 'Save changes')
            : t('保存草稿', 'Save draft')}
      </button>
      {!team && <ApplicationGuide />}
      {team && (
        <button onClick={() => done(team.org)}>
          {t('放弃修改', 'Discard edits')}
        </button>
      )}
    </section>
  );
}

type Access = Exclude<Role, 'owner'>;
type Roster = {
  members: { id: string; access: Access }[];
  applications: string[];
  sent: React.ComponentProps<typeof MemberInvites>['sent'];
};
export function RosterPanel({ api, team }: { api: API; team: Organization }) {
  const t = useText();
  const [referenceDirty, setReferenceDirty] = useState(false);
  useUnsaved(referenceDirty);
  const { data, error } = useRead<Roster>(api, {
    op: 'members',
    org: team.org,
  });
  if (error) return <p role="alert">{feedback(error, t)}</p>;
  if (!data)
    return <p role="status">{t('正在读取成员…', 'Loading members…')}</p>;
  return (
    <section
      data-editing={referenceDirty}
      onChangeCapture={(e) => {
        const field = e.target;
        if (
          field instanceof HTMLInputElement &&
          field.name === 'invite-reference'
        )
          setReferenceDirty(!!field.value.trim());
      }}
    >
      <h2>{t('团队权限', 'Team access')}</h2>
      <p>
        {t('企业编号', 'Organization ID')} · <code>{team.org}</code>
      </p>
      <p>
        {t(
          '请独立核对申请编号和身份，再授予权限。',
          'Verify the reference and identity before granting access.',
        )}
      </p>
      {data.applications.map((id) => (
        <RoleRow key={id} id={id} team={team} api={api} />
      ))}
      {data.members.map((m) => (
        <RoleRow
          key={m.id + ':' + m.access}
          id={m.id}
          current={m.access}
          team={team}
          api={api}
        />
      ))}
      {!data.applications.length && !data.members.length && (
        <p>{t('暂无其他成员或待审申请。', 'No members or requests yet.')}</p>
      )}
      <MemberInvites
        api={{
          ...api,
          run: async <T,>(cmd: Parameters<API['run']>[0]) => {
            const response = await api.run<T>(cmd);
            if (response && cmd.op === 'inviteMember') setReferenceDirty(false);
            return response;
          },
        }}
        org={team.org}
        owner={team.role === 'owner'}
        sent={data.sent}
      />
    </section>
  );
}
function RoleRow({
  api,
  team,
  id,
  current,
}: {
  api: API;
  team: Organization;
  id: string;
  current?: Access;
}) {
  const t = useText();
  const [value, select] = useState<Access>(current ?? 'viewer');
  const allowed =
    team.memberRef !== id && (current !== 'admin' || team.role === 'owner');
  function decide(op: 'admit' | 'decline' | 'remove' | 'changeRole') {
    const change = op === 'admit' || op === 'changeRole';
    const action = change
      ? t(roles[value][0], roles[value][1])
      : op === 'remove'
        ? t('移除成员', 'Remove member')
        : t('拒绝申请', 'Decline');
    if (
      allowed &&
      window.confirm(
        t('确认已核对编号与权限？', 'Reference and permissions verified?') +
          ' · ' +
          action,
      )
    )
      void api.run({
        op,
        id,
        revision: team.revision,
        org: team.org,
        human: true,
        ...(change ? { access: value } : {}),
      });
  }
  return (
    <article className="enterprise-row">
      <h3>
        {current
          ? t(roles[current][0], roles[current][1])
          : t('加入申请', 'Membership request')}
      </h3>
      <code>{id}</code>
      {allowed && (
        <>
          <label>
            {t('角色', 'Role')}
            <select
              value={value}
              onChange={(e) => select(e.target.value as Access)}
            >
              {(['viewer', 'hr', 'admin'] as const)
                .filter((r) => r !== 'admin' || team.role === 'owner')
                .map((r) => (
                  <option key={r} value={r}>
                    {t(roles[r][0], roles[r][1])}
                  </option>
                ))}
            </select>
          </label>
          <button
            disabled={current === value}
            onClick={() => decide(current ? 'changeRole' : 'admit')}
          >
            {current ? t('更新角色', 'Update role') : t('批准加入', 'Admit')}
          </button>
          <button onClick={() => decide(current ? 'remove' : 'decline')}>
            {current ? t('移除成员', 'Remove member') : t('拒绝', 'Decline')}
          </button>
        </>
      )}
    </article>
  );
}
