'use client';
import { useState } from 'react';
import { type API, useRead } from './use-api';
import { useText, feedback } from '../talent/shared';
import { companyFields } from '../../../lib/enterprise/model';
import {
  companyKeys,
  type CompanyData,
  type CompanyKey,
  validCompanyData,
} from '../../../lib/recruitment/company';
const fields: Record<CompanyKey, readonly [string, string]> = {
  ...companyFields,
  website: ['官网（仅 HTTPS 首页）', 'Website (HTTPS homepage)'],
};
const roleNames: Record<string, [string, string]> = {
  viewer: ['只读', 'Viewer'],
  hr: ['招聘人员', 'Recruiter'],
  admin: ['管理员', 'Administrator'],
};
const states: Record<string, [string, string]> = {
  pending: ['待回应', 'Pending'],
  expired: ['已到期', 'Expired'],
  joined: ['已加入', 'Joined'],
  cancelled: ['已撤销', 'Cancelled'],
  declined: ['已拒绝', 'Declined'],
};
export function companyData(data: CompanyData) {
  return Object.fromEntries(
    Object.entries(data)
      .map(([key, v]) => [key, v.trim()])
      .filter(([, v]) => !!v),
  ) as CompanyData;
}
export function CompanyProfile({
  data,
  edit,
}: {
  data: CompanyData;
  edit?: (d: CompanyData) => void;
}) {
  const t = useText();
  if (!edit && !Object.keys(data).length) return null;
  return (
    <details className="career-group">
      <summary>
        {t('企业资料与招聘职责', 'Company information and responsibility')}
      </summary>
      {edit && (
        <p>
          {t(
            '请勿输入证件或私人联系方式。负责人说明仅限企业所有者与独立审核人员查看。',
            'Omit credentials and contact details. The responsibility statement is for the owner and independent reviewer only.',
          )}
        </p>
      )}
      {companyKeys.map((key) => {
        if (!edit)
          return data[key] ? (
            <p key={key}>
              <strong>{t(...fields[key])}</strong> · {data[key]}
            </p>
          ) : null;
        const long = key === 'responsibility' || key === 'about';
        const attrs = {
          name: 'company-' + key,
          value: data[key] ?? '',
          maxLength: long ? 400 : 100,
          onChange: (e: { target: { value: string } }) =>
            edit({ ...data, [key]: e.target.value }),
        };
        return (
          <label key={key}>
            {t(...fields[key])}
            {long ? (
              <textarea {...attrs} />
            ) : (
              <input {...attrs} type={key === 'website' ? 'url' : 'text'} />
            )}
          </label>
        );
      })}
      {edit && !validCompanyData(companyData(data)) && (
        <p role="alert">
          {t(
            '检查官网格式，移除联系方式或控制字符。',
            'Check the website and remove contact details or control characters.',
          )}
        </p>
      )}
    </details>
  );
}
type Invitation = {
  id: string;
  access: string;
  expires: string;
  state: string;
};
export function TeamInbox({ api }: { api: API }) {
  const t = useText();
  const { data, error } = useRead<{
    window: null | { ref: string; expires: string };
    applications: { id: string; org: string; name: string; expires: string }[];
    invites: (Invitation & { org: string; name: string })[];
  }>(api, { op: 'teamInbox' });
  return (
    <section>
      <h2>{t('我的成员邀请', 'My membership invitations')}</h2>
      <p>
        {t(
          '如有需要，生成一次性邀请编号交给已核实的企业负责人。有效期 24 小时。收到邀请后仍需本人接受。',
          'You can share a one-use reference with a verified team manager. It expires after 24 hours. Joining still requires your acceptance.',
        )}
      </p>
      {error ? (
        <p role="alert">{feedback(error, t)}</p>
      ) : !data ? (
        <p>{t('正在读取…', 'Loading…')}</p>
      ) : (
        <>
          {data.applications?.map((row) => (
            <article key={row.id} className="s8-card">
              <h3>
                {row.name} · {t('申请中', 'Application pending')}
              </h3>
              <p>
                {t('核对企业编号', 'Check organization ID')}{' '}
                <code>{row.org}</code>
              </p>
              <p>
                {t(
                  '请向所有者提供申请编号',
                  'Share this reference with the owner',
                )}{' '}
                <code data-application>{row.id}</code>
              </p>
              <p>
                {t('截止', 'Expires')} ·{' '}
                {new Date(row.expires).toLocaleString()}
              </p>
            </article>
          ))}
          {data.window ? (
            <p>
              <code data-invite-ref>{data.window.ref}</code>
              <br />
              {t('截止', 'Expires')} ·{' '}
              {new Date(data.window.expires).toLocaleString()}
            </p>
          ) : (
            <button onClick={() => api.run({ op: 'openWindow', human: true })}>
              {t('生成邀请编号', 'Generate reference')}
            </button>
          )}
          {(data.window || data.invites.length > 0) && (
            <button
              onClick={() => {
                if (
                  window.confirm(
                    t(
                      '关闭编号并撤销所有待回应邀请？',
                      'Close the reference and cancel pending invitations?',
                    ),
                  )
                )
                  void api.run({ op: 'closeWindow', human: true });
              }}
            >
              {t('停止接收邀请', 'Stop invitations')}
            </button>
          )}
          {data.invites.map((row) => (
            <article key={row.id} data-invite={row.id} className="s8-card">
              <h3>
                {row.name} · {t(...roleNames[row.access])}
              </h3>
              <p>
                {t('截止', 'Expires')} ·{' '}
                {new Date(row.expires).toLocaleString()}
              </p>
              {['joined', 'declined'].map((decision) => (
                <button
                  key={decision}
                  onClick={() => {
                    if (
                      window.confirm(
                        decision === 'joined'
                          ? t('确认加入该组织？', 'Join this organization?')
                          : t('确定拒绝？', 'Decline this invitation?'),
                      )
                    )
                      void api.run({
                        op: 'replyMember',
                        id: row.id,
                        org: row.org,
                        decision,
                        human: true,
                      });
                  }}
                >
                  {decision === 'joined'
                    ? t('接受邀请', 'Accept invitation')
                    : t('拒绝邀请', 'Decline invitation')}
                </button>
              ))}
            </article>
          ))}
        </>
      )}
    </section>
  );
}
export function MemberInvites({
  api,
  org,
  owner,
  sent,
}: {
  api: API;
  org: string;
  owner: boolean;
  sent: Invitation[];
}) {
  const t = useText(),
    [ref, enter] = useState(''),
    [access, select] = useState('viewer');
  return (
    <>
      <h3>{t('站内邀请成员', 'Invite a member')}</h3>
      <label>
        {t('对方的邀请编号', 'Recipient reference')}
        <input
          name="invite-reference"
          value={ref}
          onChange={(e) => enter(e.target.value.trim())}
        />
      </label>
      <label>
        {t('拟授予的角色', 'Requested role')}
        <select
          name="invite-role"
          value={access}
          onChange={(e) => select(e.target.value)}
        >
          {(owner ? ['viewer', 'hr', 'admin'] : ['viewer', 'hr']).map((k) => (
            <option value={k} key={k}>
              {t(...roleNames[k])}
            </option>
          ))}
        </select>
      </label>
      <button
        disabled={!ref}
        onClick={async () => {
          if (
            window.confirm(
              t(
                '仅发起一次站内成员邀请？',
                'Create one in-app membership invitation?',
              ),
            ) &&
            (await api.run({
              op: 'inviteMember',
              org,
              id: ref,
              access,
              human: true,
            }))
          ) {
            enter('');
            select('viewer');
          }
        }}
      >
        {t('发起成员邀请', 'Create invitation')}
      </button>
      {sent.length > 0 && (
        <details>
          <summary>{t('最近成员邀请', 'Recent invitations')}</summary>
          {sent.map((row) => (
            <p key={row.id}>
              {row.id.slice(0, 8)} · {t(...roleNames[row.access])} ·{' '}
              {t(...states[row.state])} ·{' '}
              {new Date(row.expires).toLocaleString()}
            </p>
          ))}
        </details>
      )}
    </>
  );
}
