'use client';
import {ContactExchange} from './contact-exchange';
import { useUnsaved } from '../talent/unsaved';
import { QueueFilters, useQueueFilter } from './staff-queue';
import { uuid } from '../../../lib/business/protocol.mjs';
import { useState } from 'react';
import { useText, feedback } from '../talent/shared';
import { type API, isTransientReadError, useRead } from './use-api';

const dictionary: Record<string, [string, string]> = {
  holdOrg: ['暂停企业招聘', 'Suspend organization recruiting'],
  holdSender: ['暂停发件人招聘', 'Suspend sender recruitment'],
  releaseHold: ['解除招聘限制', 'Release restriction'],
  safety: ['安全事件', 'Safety'],
  verification: ['资格待核', 'Verification'],
  member: ['限制发件人招聘', 'Sender restricted'],
  organization: ['限制企业招聘', 'Organization restricted'],
  released: ['已解除限制', 'Restriction released'],
  arm: ['申请确认', 'Prepare approval'],
  newTask: ['新建任务', 'Create task'],
  open: ['待处理', 'Open'],
  review: ['人工处理中', 'Under manual review'],
  closed: ['已结束', 'Closed'],
  access: ['权限', 'Access'],
  company: ['企业', 'Company'],
  consent: ['资料授权', 'Consent'],
  contact: ['招聘联系', 'Contact'],
  pending: ['待回应', 'Pending'],
  accepted: ['已接受', 'Accepted'],
  declined: ['已拒绝', 'Declined'],
  ignored: ['已忽略', 'Ignored'],
  cancelled: ['已取消', 'Cancelled'],
  expired: ['已到期', 'Expired'],
  approve: ['审核通过', 'Approved'],
  reject: ['已驳回', 'Rejected'],
  disableOrg: ['已停用企业', 'Disabled organization'],
  resolve: ['处理工单', 'Reviewed case'],
};
function useLabels() {
  const t = useText();
  return (k: string) => (dictionary[k] ? t(...dictionary[k]) : k);
}
type Intent = {
  exchangeRecord?:string;
  id: string;
  org: string;
  state: string;
  created: string;
  company?: string;
  seen: boolean;
  expires: string;
  own?: boolean;
};
type Inbox = {
  rows: Intent[];
  more: boolean;
  unread: number;
  preferences: { accepting: boolean; badge: boolean; revision: number };
  blocked: string[];
  blockedCompanies?: Record<string, string | null>;
};
function PageButtons({
  page,
  go,
  more,
}: {
  page: number;
  go: (n: number) => void;
  more: boolean;
}) {
  const t = useText();
  if (!page && !more) return null;
  return (
    <div className="s8-row">
      <button disabled={!page} onClick={() => go(page - 1)}>
        {t('上一页', 'Previous')}
      </button>
      <span>
        {t('页码', 'Page')} {page + 1}
      </span>
      <button disabled={!more} onClick={() => go(page + 1)}>
        {t('下一页', 'Next')}
      </button>
    </div>
  );
}
type ContactProfile = { state: string; contact: boolean; approved: unknown };

export function Mail({
  api,
  allowReport,
  showProfile,
}: {
  api: API;
  allowReport: boolean;
  showProfile?: () => void;
}) {
  const t = useText(),
    label = useLabels();
  const [page, go] = useState(0);
  const [pending, stage] = useState<Inbox['preferences']>();
  async function update(next: Inbox['preferences']) {
    stage(next);
    try {
      await api.run({ op: 'preferences', ...next });
    } finally {
      stage(undefined);
    }
  }
  // The preference alone cannot establish permission. Read current owner
  // consent only when that stage is available, and never assume permission.
  const profile = useRead<ContactProfile>(
    api,
    showProfile ? { op: 'self' } : null,
  );
  const { data, error } = useRead<Inbox>(api, { op: 'inbox', page });
  if (error && api.replySaved && isTransientReadError(error)) {
    return (
      <p role="alert">
        {t('回应已保存，意向列表暂未刷新。', 'Reply saved. The inbox could not refresh.')}{' '}
        <button type="button" onClick={api.resume}>
          {t('重新读取列表', 'Reload inbox')}
        </button>
      </p>
    );
  }
  if (error) return <p role="alert">{feedback(error, t)}</p>;
  if (!data) return <p>{t('读取中…', 'Loading…')}</p>;
  const { accepting, badge, revision } = pending ?? data.preferences;
  const own = profile.data;
  const active = own?.state === 'active' && !!own.approved;
  const status = !showProfile
    ? t(
        '求职资料暂不可用，无法核实联系授权。仅勾选偏好不会开启联系。',
        'Profiles are unavailable. Consent cannot be verified. Preferences alone do not enable contact.',
      )
    : profile.error
      ? t(
          '无法核实当前授权，请稍后重试。',
          'Consent could not be verified. Try again later.',
        )
      : !own || pending
        ? t('正在核对联系授权…', 'Checking contact consent…')
        : !active
          ? t(
              '目前没有可检索的授权资料。勾选接收偏好不会让企业联系到你。',
              'You have no active profile. This preference alone cannot enable contact.',
            )
          : !own.contact
            ? t(
                '当前展示版本未允许联系。请在求职资料中预览并确认授权。',
                'Your current profile does not allow contact. Preview and approve contact in My profile.',
              )
            : !data.preferences.accepting
              ? t(
                  '已停止接收。原有资料授权不变。',
                  'New requests are off. Your profile consent is unchanged.',
                )
              : t(
                  '已允许符合条件的企业发送站内意向。已拒收的企业除外。',
                  'Eligible teams can send in-app requests, except organizations you blocked.',
                );
  return (
    <section>
      <h2>
        {t('接收偏好与授权', 'Preferences and consent')}{' '}
        {badge && data.unread > 0 && (
          <span className="s8-tag">
            {data.unread} {t('未读', 'unread')}
          </span>
        )}
      </h2>
      <div className="career-guide career-contact">
        <p id="career-contact-status" role="status">
          {status}
        </p>
        {showProfile && own && (!active || !own.contact) && (
          <button type="button" onClick={showProfile}>
            {t('查看求职授权', 'Check profile consent')}
          </button>
        )}
      </div>
      <label>
        <input
          type="checkbox"
          aria-describedby="career-contact-status"
          name="accepting"
          checked={accepting}
          onChange={() => {
            if (
              accepting &&
              !window.confirm(
                t(
                  '停止接收将取消待回应意向。继续？',
                  'Cancel pending requests and stop receiving new ones?',
                ),
              )
            )
              return;
            void update({
              revision,
              accepting: !accepting,
              badge,
            });
          }}
        />
        {t(
          '接收意向（仍需个人资料单独授权）',
          'Receive requests subject to profile consent',
        )}
      </label>
      <label>
        <input
          type="checkbox"
          name="badge"
          checked={badge}
          onChange={() => void update({ revision, accepting, badge: !badge })}
        />
        {t('显示未读数量', 'Show unread count')}
      </label>
      {data.unread > 0 && (
        <button onClick={() => api.run({ op: 'readAll' })}>
          {t('全部标为已读', 'Mark all as read')}
        </button>
      )}
      {!data.rows.length && <p>{t('暂无站内意向。', 'No requests yet.')}</p>}
      {data.rows.map((row) => (
        <article className="s8-card" key={row.id}>
          <h3>
            {row.company || t('企业不可用', 'Organization unavailable')} ·{' '}
            {label(row.state)}
          </h3>
          <p>
            {t('意向回执', 'Request reference')}{' '}
            <code>{row.id.slice(0, 8)}</code> · {t('企业', 'Organization')}{' '}
            <code>{row.org.slice(0, 8)}</code>
          </p>
          <p>{new Date(row.created).toLocaleString()}</p>
          {row.state === 'pending' && (
            <>
              <p>
                {t('到期', 'Expires')} ·{' '}
                {new Date(row.expires).toLocaleString()}
              </p>
              {!row.seen && (
                <button onClick={() => api.run({ op: 'read', id: row.id })}>
                  {t('标为已读', 'Mark as read')}
                </button>
              )}
              {['accepted', 'declined', 'ignored'].map((decision) => (
                <button
                  key={decision}
                  onClick={() => {
                    if (
                      window.confirm(
                        t(
                          '确认回应？不会共享个人联系方式。',
                          'Confirm this response? No contact details will be shared.',
                        ),
                      )
                    )
                      void api.run({ op: 'reply', decision, id: row.id });
                  }}
                >
                  {decision === 'accepted'
                    ? t('接受', 'Accept')
                    : decision === 'declined'
                      ? t('拒绝', 'Decline')
                      : t('忽略', 'Ignore')}
                </button>
              ))}
            </>
          )}
          {row.state==='accepted'&&row.company&&row.exchangeRecord&&uuid(row.exchangeRecord)&&
            <ContactExchange onRenew={api.resume} key={api.scope+row.exchangeRecord} scope={api.scope} record={row.exchangeRecord} intent={row.id} person/>}
          {allowReport && (
            <button
              onClick={() => {
                if (
                  window.confirm(
                    t(
                      '仅提交此条意向的引用供人工核查？不会转发简历。',
                      'Submit this reference for manual review? No résumé is shared.',
                    ),
                  )
                )
                  void api.run({
                    op: 'report',
                    subject: 'contact',
                    id: row.id,
                  });
              }}
            >
              {t('举报此意向', 'Report request')}
            </button>
          )}
          {!data.blocked.includes(row.org) && (
            <button
              onClick={() => {
                if (
                  window.confirm(
                    t(
                      '拒收该企业并取消待回应意向？',
                      'Block this organization and cancel pending requests?',
                    ),
                  )
                )
                  void api.run({ op: 'block', org: row.org });
              }}
            >
              {t('拒收此企业', 'Block')}
            </button>
          )}
        </article>
      ))}
      <PageButtons page={page} go={go} more={data.more} />
      {data.blocked.map((org) => {
        const row = data.rows.find((item) => item.org === org);
        // A current row with no visible label takes precedence over any hint.
        const company = row ? row.company : data.blockedCompanies?.[org];
        const short = org.slice(0, 8);
        const code = data.blocked.some((other) => other !== org && other.startsWith(short))
          ? org : short;
        return (
          <button key={org} onClick={() => api.run({ op: 'unblock', org })}>
            {t('解除拒收', 'Unblock')} ·{' '}
            {company || t('企业不可用', 'Organization unavailable')} · {code}
          </button>
        );
      })}
    </section>
  );
}
export function Sent({
  api,
  org,
  canWrite,
}: {
  api: API;
  org: string;
  canWrite: boolean;
}) {
  const t = useText(),
    label = useLabels();
  const [page, go] = useState(0);
  // Row reads temporarily unmount exchanges on offline/revalidation.
  // Keep only a local selection per owner, organization and exact intent.
  const [selection, chooseJob] = useState<Record<string,string>>({});
  const choiceKey=(row:Intent)=>JSON.stringify([api.scope,org,row.id,row.exchangeRecord]);
  const { data, error } = useRead<{ items: Intent[]; more: boolean }>(api, {
    op: 'sent',
    org,
    page,
  });
  return (
    <section>
      <h2>{t('联系记录', 'Request history')}</h2>
      {error ? (
        <p role="alert">{feedback(error, t)}</p>
      ) : !data ? (
        <p>{t('读取中…', 'Loading…')}</p>
      ) : !data.items.length ? (
        <p>{t('暂无记录。', 'No history.')}</p>
      ) : (
        data.items.map((row) => (
          <article key={row.id}>
            <code data-sent-ref>{row.id.slice(0, 8)}</code> · {label(row.state)}{' '}
            · {new Date(row.created).toLocaleString()}
            {row.state==='accepted'&&row.own&&canWrite&&row.exchangeRecord&&uuid(row.exchangeRecord)&&
              <ContactExchange onRenew={api.resume} key={api.scope+row.exchangeRecord} scope={api.scope} record={row.exchangeRecord} intent={row.id} person={false}
                draftJob={selection[choiceKey(row)]}
                onJobChange={job=>chooseJob(old=>({...old,[choiceKey(row)]:job}))}/>}
            {row.state === 'pending' && row.own && canWrite && (
              <button
                onClick={() => {
                  if (
                    window.confirm(
                      t(
                        '撤回这条本人发起的意向？',
                        'Withdraw this request you initiated?',
                      ),
                    )
                  )
                    void api.run({ op: 'cancelIntent', org, id: row.id });
                }}
              >
                {t('撤回', 'Withdraw')}
              </button>
            )}
          </article>
        ))
      )}
      {data && <PageButtons page={page} go={go} more={data.more} />}
    </section>
  );
}
type Report = {
  id: string;
  subject: string;
  revision: number;
  state: string;
  note?: string;
  response?: string;
  linked: boolean;
  restriction?: string;
};
type Usage = {
  support: { used: number; limit: number } | null;
  ledger: { action: string; occurred: string }[];
  provisioned: boolean;
  limit: number;
  used: number;
  active: number;
  slots: number;
  expires: string;
};
export function Limits({ api, org }: { api: API; org?: string }) {
  const t = useText(),
    label = useLabels(),
    { data, error } = useRead<Usage>(api, {
      op: 'usage',
      ...(org ? { org } : {}),
    });
  return (
    <section>
      <h2>
        {org
          ? t('企业服务额度', 'Organization limits')
          : t('个人服务额度', 'Personal limits')}
      </h2>
      {!org && data?.support && (
        <p>
          {t(
            '免费工单 · 过去 24 小时已用',
            'Free support requests used in the last 24 hours',
          )}{' '}
          {data.support.used} / {data.support.limit} · {t('剩余', 'Remaining')}{' '}
          {Math.max(0, data.support.limit - data.support.used)}
        </p>
      )}
      {error ? (
        <p role="alert">{feedback(error, t)}</p>
      ) : !data ? (
        <p>{t('读取中…', 'Loading…')}</p>
      ) : data.provisioned ? (
        <>
          <p>
            {t('本月已用', 'Monthly usage')} {data.used} / {data.limit} ·{' '}
            {t('剩余', 'Remaining')} {Math.max(0, data.limit - data.used)}
          </p>
          {org && (
            <p>
              {t('活动任务', 'Active tasks')} {data.active} / {data.slots}
            </p>
          )}
          {data.used > data.limit || data.active > data.slots ? (
            <p role="alert">
              {t(
                '用量或任务名额超出当前额度，历史保留，请先暂停超额任务。',
                'Over the current limit. History is retained. Pause excess tasks first.',
              )}
            </p>
          ) : null}
          <p>
            {t('截止', 'Expires')} {new Date(data.expires).toLocaleString()}
          </p>
        </>
      ) : (
        <p>
          {t(
            '暂无额外核准额度。此处不提供付费购买。',
            'No additional allocation. Purchases are not available.',
          )}
        </p>
      )}
      {data && !data.provisioned && data.expires && (
        <p>
          {t('上一期限已结束。', 'Previous allocation expired.')}{' '}
          {new Date(data.expires).toLocaleString()}
        </p>
      )}
      {data && (
        <details>
          <summary>{t('最近用量变动', 'Recent usage')}</summary>
          {!data.ledger.length && <p>{t('暂无用量', 'No usage')}</p>}
          {data.ledger.map((x, i) => (
            <p key={i}>
              {label(x.action)} · {new Date(x.occurred).toLocaleString()} · 1
            </p>
          ))}
        </details>
      )}
    </section>
  );
}
function Case({
  item,
  api,
  canHold,
  hidden,
}: {
  item: Report;
  api: API;
  canHold: boolean;
  hidden: boolean;
}) {
  const t = useText(),
    label = useLabels(),
    [reason, choose] = useState(''),
    [response, edit] = useState('');
  const basis = { human: true, id: item.id, revision: item.revision };
  function decide(op: 'holdSender' | 'holdOrg' | 'releaseHold') {
    if (
      reason &&
      window.confirm(
        label(op) +
          ' · ' +
          label(reason) +
          ' · ' +
          t('确认仅变更招聘权限？', 'Confirm the recruiting-only change?'),
      )
    )
      void api.run({ op, reason, ...basis });
  }
  const held = ['member', 'organization'].includes(item.restriction ?? '');
  return (
    <article className="s8-card" data-ticket={item.id} hidden={hidden}>
      <h3>
        {item.id.slice(0, 8)} · {label(item.subject)} · {label(item.state)}
      </h3>
      {item.note && <p>{item.note}</p>}
      {item.response && <p>{item.response}</p>}
      {item.restriction && <p>{label(item.restriction)}</p>}
      {item.state !== 'closed' && (
        <>
          <label>
            {t(
              '处理说明（可选，提交人可见）',
              'Optional response visible to the reporter',
            )}
            <textarea
              value={response}
              maxLength={300}
              rows={2}
              onChange={(e) => edit(e.target.value)}
            />
          </label>
          {['review', 'closed']
            .filter((k) => k !== item.state)
            .map((decision) => (
              <button
                key={decision}
                className={
                  api.staff &&
                  (decision === 'review' || item.state === 'review')
                    ? 's8-primary'
                    : undefined
                }
                onClick={() => {
                  if (
                    window.confirm(
                      t('确认变更工单状态？', 'Change this case status?'),
                    )
                  )
                    void api.run({
                      op: 'resolve',
                      ...basis,
                      decision,
                      ...(response.trim() ? { response: response.trim() } : {}),
                    });
                }}
              >
                {decision === 'review'
                  ? t('开始人工处理', 'Start manual review')
                  : t('结束工单', 'Close case')}
              </button>
            ))}
        </>
      )}
      {item.linked &&
        (held || (canHold && item.state === 'review' && !item.restriction)) && (
          <>
            <p>
              {t(
                '仅针对已核实工单关联的招聘活动，不更改个人登录或权益。',
                'Only the recruiting activity associated with this verified case is affected. Sign-in and service rights stay unchanged.',
              )}
            </p>
            <label>
              {t('操作依据', 'Reason for action')}
              <select
                name="review-reason"
                value={reason}
                onChange={(e) => choose(e.target.value)}
              >
                <option value="">{t('选择依据', 'Select reason')}</option>
                {['safety', 'consent', 'verification'].map((k) => (
                  <option value={k} key={k}>
                    {label(k)}
                  </option>
                ))}
              </select>
            </label>
            {held ? (
              <button disabled={!reason} onClick={() => decide('releaseHold')}>
                {label('releaseHold')}
              </button>
            ) : (
              <>
                <button disabled={!reason} onClick={() => decide('holdSender')}>
                  {label('holdSender')}
                </button>
                <button disabled={!reason} onClick={() => decide('holdOrg')}>
                  {label('holdOrg')}
                </button>
              </>
            )}
          </>
        )}
    </article>
  );
}
export function Support({ api }: { api: API }) {
  const t = useText(),
    label = useLabels();
  const [mine, browse] = useState(0),
    [note, describe] = useState('');
  useUnsaved(!!note.trim());
  const own = useRead<Report[]>(api, { op: 'reports', page: mine });
  const [subject, choose] = useState('access');
  return (
    <>
      <Limits api={api} />
      <section>
        <h2>{t('提交服务问题', 'Report an issue')}</h2>
        <label>
          {t('类别', 'Category')}
          <select value={subject} onChange={(e) => choose(e.target.value)}>
            {['access', 'company', 'consent', 'contact'].map((k) => (
              <option key={k} value={k}>
                {label(k)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t(
            '问题说明（选填，不填个人资料）',
            'Optional description, without personal information',
          )}
          <textarea
            maxLength={300}
            value={note}
            onChange={(e) => describe(e.target.value)}
          />
        </label>
        <button
          onClick={async () => {
            if (
              await api.run({
                op: 'report',
                subject,
                ...(note.trim() ? { note: note.trim() } : {}),
              })
            ) {
              describe('');
              browse(0);
            }
          }}
        >
          {t('提交问题类别', 'Submit category')}
        </button>
        {own.error && <p role="alert">{feedback(own.error, t)}</p>}
        {own.data?.map((r) => (
          <p key={r.id}>
            {r.id.slice(0, 8)} · {label(r.subject)} · {label(r.state)} {r.note}{' '}
            {r.response}
          </p>
        ))}
        <PageButtons page={mine} go={browse} more={own.data?.length === 25} />
      </section>
    </>
  );
}

type Desk = {
  cases: Report[];
  more: boolean;
  metrics: { open: number; onHold: number; approved: number };
  history: {
    action: string;
    stamp: string;
    category?: string;
    ref: string;
  }[];
};
function validDesk(data: Desk) {
  return (
    !!data &&
    typeof data.more === 'boolean' &&
    !!data.metrics &&
    [data.metrics.open, data.metrics.onHold, data.metrics.approved].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) &&
    Array.isArray(data.cases) &&
    data.cases.every(
      (item) =>
        item &&
        uuid(item.id) &&
        Number.isSafeInteger(item.revision) &&
        item.revision > 0 &&
        typeof item.linked === 'boolean' &&
        ['open', 'review', 'closed'].includes(item.state) &&
        ['access', 'consent', 'company', 'contact'].includes(item.subject) &&
        [item.note, item.response, item.restriction].every(
          (s) => s == null || typeof s === 'string',
        ),
    ) &&
    Array.isArray(data.history) &&
    data.history.every(
      (row) =>
        row &&
        typeof row.action === 'string' &&
        typeof row.ref === 'string' &&
        typeof row.stamp === 'string' &&
        (row.category == null || typeof row.category === 'string'),
    )
  );
}
export function OperationsDesk({
  api,
  canHold,
  retry,
}: {
  api: API;
  canHold: boolean;
  retry?: () => void;
}) {
  const t = useText(),
    label = useLabels();
  const [page, go] = useState(0);
  const filter = useQueueFilter();
  const matches = (item: Report) =>
    filter.matches(item.id.slice(0, 8), item.state);
  const result = useRead<Desk>(api, { op: 'desk', page });
  const desk =
    result.data !== undefined && !validDesk(result.data)
      ? { data: undefined, error: new Error('invalid-desk') }
      : result;
  return (
    <>
      {desk.error && (
        <p role="alert">
          {api.staff
            ? t(
                '工单加载失败，请重新检查。',
                'Cases could not be loaded. Retry to check again.',
              )
            : feedback(desk.error, t)}{' '}
          {retry && (
            <button type="button" onClick={retry}>
              {t('重新检查', 'Retry')}
            </button>
          )}
        </p>
      )}
      {retry && !desk.data && !desk.error && (
        <p role="status">{t('正在读取工单…', 'Loading cases…')}</p>
      )}
      {desk.data && (
        <section>
          {!api.staff && <h2>{t('运营处理', 'Operations')}</h2>}
          {retry && (
            <a className="staff-history-link" href="#staff-history">
              {t('查看最近操作', 'Jump to recent actions')} ↓
            </a>
          )}
          {api.staff ? (
            <dl className="staff-metrics">
              <div>
                <dt>{t('待处理', 'Open')}</dt>
                <dd>{desk.data.metrics.open}</dd>
              </div>
              <div>
                <dt>{t('招聘限制', 'Restrictions')}</dt>
                <dd>{desk.data.metrics.onHold}</dd>
              </div>
              <div>
                <dt>{t('有效企业', 'Verified organizations')}</dt>
                <dd>{desk.data.metrics.approved}</dd>
              </div>
            </dl>
          ) : (
            <p>
              {t('待处理', 'Open')} {desk.data.metrics.open} ·{' '}
              {t('招聘限制', 'Restrictions')} {desk.data.metrics.onHold} ·{' '}
              {t('有效企业', 'Verified organizations')}{' '}
              {desk.data.metrics.approved}
            </p>
          )}
          {api.staff && desk.data.cases.length > 0 && (
            <QueueFilters
              filter={filter}
              count={desk.data.cases.filter(matches).length}
              total={desk.data.cases.length}
              desk
            />
          )}
          {retry && !desk.data.cases.length && (
            <p>{t('本页暂无工单。', 'No cases on this page.')}</p>
          )}
          {desk.data.cases.map((c) => (
            <Case
              canHold={canHold}
              key={c.id + ':' + c.revision}
              item={c}
              hidden={!matches(c)}
              api={api}
            />
          ))}
          <PageButtons
            page={page}
            go={(n) => {
              filter.clear();
              go(n);
            }}
            more={desk.data.more}
          />
          <h3
            id={retry ? 'staff-history' : undefined}
            tabIndex={retry ? -1 : undefined}
          >
            {t('最近操作', 'Recent actions')}
          </h3>
          {retry && !desk.data.history.length && (
            <p>{t('暂无操作记录。', 'No recent actions.')}</p>
          )}
          {desk.data.history.map((r, i) => (
            <p key={i}>
              {label(r.action)} · {r.category && label(r.category)} · {r.ref} ·{' '}
              {new Date(r.stamp).toLocaleString()}
            </p>
          ))}
        </section>
      )}
    </>
  );
}
