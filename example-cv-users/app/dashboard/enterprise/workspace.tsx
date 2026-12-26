'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import {
  companyFields,
  keys,
  roles,
  validCompany,
  type Company,
  type Home,
  type Org,
  type Role,
  type Ticket,
} from '../../../lib/enterprise/model';
import type { Hit } from '../../../lib/talent/model';
import { Card, rpc, feedback, useText } from '../talent/shared';
import { useUnsaved } from '../talent/unsaved';
import { Search } from '../talent/search/search';
const copy: Record<string, [string, string]> = {
  OWNER: ['所有者', 'Owner'],
  ADMIN: ['管理员', 'Admin'],
  HR: ['招聘 HR', 'Recruiter'],
  VIEWER: ['只读', 'Viewer'],
  DRAFT: ['企业草稿', 'Draft'],
  PENDING: ['待审核', 'In review'],
  VERIFIED: ['已认证', 'Verified'],
  REJECTED: ['已驳回', 'Rejected'],
  DISABLED: ['已停用', 'Disabled'],
  EXPIRED: ['已过期', 'Expired'],
  ACCEPTED: ['已接受', 'Accepted'],
  DECLINED: ['已拒绝', 'Declined'],
  IGNORED: ['已忽略', 'Ignored'],
  CANCELLED: ['已取消', 'Cancelled'],
  WITHDRAWN: ['企业已撤回', 'Withdrawn by company'],
  overview: ['概览', 'Overview'],
  profile: ['企业资料', 'Company'],
  members: ['成员与权限', 'Members'],
  search: ['人才检索', 'Search'],
  saved: ['人才收藏', 'Saved'],
  sent: ['联系状态', 'Contact'],
  settings: ['设置', 'Settings'],
};
const blank: Company = {
  zh: '',
  en: '',
  industry: '',
  city: '',
  about: '',
  website: '',
  size: '',
  responsibility: '',
};
type Data = Record<string, unknown>;
type Run = (action: string, args?: Data) => Promise<void>;
type Activity = {
  saved: Hit[];
  sent: { id: string; name?: string; state: string }[];
};
function useCopy() {
  const t = useText();
  const text = (key: string) => (copy[key] ? t(...copy[key]) : key);
  const name = (p: Company) => t(p.zh, p.en) || p.zh || p.en;
  return { t, text, name };
}
function Profile({ value }: { value: Company }) {
  const { t } = useCopy();
  return (
    <dl className="hr-info">
      {keys.map((k) => (
        <div key={k}>
          <dt>{t(companyFields[k][0], companyFields[k][1])}</dt>
          <dd>{value[k] || '—'}</dd>
        </div>
      ))}
    </dl>
  );
}
type Edit = { owner?: string; profile: Company; basis?: number };
function Editor({
  edit,
  org,
  run,
  mark,
}: {
  org?: Org;
  run: Run;
  edit?: Edit;
  mark: (edit?: Edit) => void;
}) {
  const { t } = useCopy();
  const previous = edit?.owner === org?.id ? edit : undefined;
  const [profile, set] = useState(previous?.profile ?? org?.profile ?? blank);
  const [basis, rebase] = useState(previous?.basis ?? org?.revision);
  const outdated = basis !== org?.revision;
  const [preview, show] = useState(false);
  const valid = validCompany(profile);
  const complete = keys.every((k) => k === 'website' || profile[k].trim());
  return (
    <section>
      <h2>
        {org
          ? t('编辑企业资料', 'Edit company')
          : t('创建企业草稿', 'Create a company')}
      </h2>
      <p>
        {t(
          '仅限虚构资料。提交时除网址外均必填。编辑已认证资料会立即停止检索并需要重新审核。',
          'Synthetic data only. All fields except website are needed for review. Editing a verified company suspends access until reviewed again.',
        )}
      </p>
      {outdated && (
        <p role="alert">
          {t(
            '其他成员已更新企业资料。请保留本页修改，再重新读取。',
            'Company changed. Copy your edits before reloading.',
          )}
          <button
            onClick={() => {
              set(org?.profile ?? blank);
              rebase(org?.revision);
              mark(undefined);
            }}
          >
            {t('放弃修改并重新读取', 'Discard edits and reload')}
          </button>
        </p>
      )}
      {preview ? (
        <Profile value={profile} />
      ) : (
        <div className="s8-grid">
          {keys.map((k) => {
            const long = ['about', 'responsibility'].includes(k);
            const props = {
              name: k,
              value: profile[k],
              maxLength: long ? 800 : 120,
              onChange: (e: { target: { value: string } }) => (
                mark({
                  owner: org?.id,
                  profile: { ...profile, [k]: e.target.value },
                  basis,
                }),
                set({ ...profile, [k]: e.target.value })
              ),
            };
            return (
              <label key={k}>
                {t(companyFields[k][0], companyFields[k][1])}
                {long ? (
                  <textarea rows={4} {...props} />
                ) : (
                  <input type="text" {...props} />
                )}
              </label>
            );
          })}
        </div>
      )}
      {!valid && (
        <p>
          {t(
            '请填写企业名称，使用虚构网址，例如 https://studio.example.invalid。',
            'Enter a company name. Use a synthetic URL such as https://studio.example.invalid.',
          )}
        </p>
      )}
      <div className="s8-row">
        <button onClick={() => show(!preview)}>
          {preview ? t('返回编辑', 'Edit') : t('预览资料', 'Preview')}
        </button>
        <button
          data-op="save-company"
          className="s8-primary"
          disabled={!valid || outdated}
          onClick={() =>
            run(org ? 'edit' : 'create', {
              profile,
              ...(org ? { org: org.id, revision: org.revision } : {}),
            })
          }
        >
          {t('保存企业草稿', 'Save company draft')}
        </button>
        {org && ['DRAFT', 'REJECTED'].includes(org.status) && (
          <button
            data-op="submit"
            disabled={
              outdated ||
              !complete ||
              keys.some((k) => profile[k] !== org.profile[k])
            }
            onClick={() =>
              run('submit', { org: org.id, revision: org.revision })
            }
          >
            {t('提交审核', 'Submit for review')}
          </button>
        )}
      </div>
    </section>
  );
}
function Members({ org, run, tag }: { org: Org; run: Run; tag: string }) {
  const { t, text } = useCopy();
  const [target, setTarget] = useState(''),
    [role, setRole] = useState<Role>('HR');
  const manage = org.role === 'OWNER' || org.role === 'ADMIN';
  const choices = roles
    .filter((r) => r !== 'ADMIN' || org.role === 'OWNER')
    .map((r) => (
      <option key={r} value={r}>
        {text(r)}
      </option>
    ));
  return (
    <section>
      <h2>{text('members')}</h2>
      <p>
        {t(
          '所有者管理认证。管理员可管理 HR 和只读成员。HR 可检索、收藏和提出联系意向。只读成员仅查看。',
          'Owners control verification. Admins manage recruiters and viewers. Recruiters can search, save and propose contact. Viewers can only read.',
        )}
      </p>
      {manage && (
        <form
          className="s8-row"
          onSubmit={(e) => {
            e.preventDefault();
            void run('invite', { org: org.id, role, tag: target.trim() });
          }}
        >
          <label>
            {t('成员代号', 'Member code')}
            <input
              type="text"
              name="member"
              value={target}
              maxLength={36}
              onChange={(e) => setTarget(e.target.value)}
            />
          </label>
          <label>
            {t('角色', 'Role')}
            <select
              value={role}
              name="role"
              onChange={(e) => setRole(e.target.value as Role)}
            >
              {choices}
            </select>
          </label>
          <button data-op="invite" disabled={!target.trim()}>
            {t('模拟邀请', 'Invite locally')}
          </button>
        </form>
      )}
      {org.members.map((m) => (
        <div key={m.tag} data-member={m.tag} className="hr-line s8-row">
          <strong>
            {m.tag} · {text(m.role)}
          </strong>
          {manage &&
            m.role !== 'OWNER' &&
            m.tag !== tag &&
            (org.role === 'OWNER' || m.role !== 'ADMIN') && (
              <>
                <select
                  aria-label={t('修改角色', 'Change role') + ' ' + m.tag}
                  value={m.role}
                  onChange={(e) =>
                    run('role', {
                      org: org.id,
                      tag: m.tag,
                      role: e.target.value,
                    })
                  }
                >
                  {choices}
                </select>
                <button
                  data-op="remove"
                  onClick={() => run('remove', { org: org.id, tag: m.tag })}
                >
                  {t('移除', 'Remove')}
                </button>
              </>
            )}
        </div>
      ))}
      {org.invitations.map((v, i) => (
        <p key={i}>
          {v.tag} · {text(v.role)} ·{' '}
          {v.state === 'PENDING'
            ? t('待回应', 'Awaiting response')
            : text(v.state)}
        </p>
      ))}
    </section>
  );
}
function Invitation({
  item,
  kind,
  run,
}: {
  item: Ticket;
  kind: 'review' | 'membersReply' | 'respond';
  run: Run;
}) {
  const { t, text, name } = useCopy();
  const [reason, setReason] = useState('');
  const review = kind === 'review';
  return (
    <section key={item.id || item.org} data-ticket={kind}>
      <small>
        {review
          ? t('合成审核夹具', 'Synthetic review')
          : kind === 'respond'
            ? t('模拟招聘意向', 'Contact proposal')
            : t('成员邀请', 'Membership invitation')}
      </small>
      <h3>
        {name(item.profile)} {item.role && text(item.role)}
      </h3>
      {review ? (
        <>
          <Profile value={item.profile} />
          <label>
            {t('驳回原因（驳回时必填）', 'Reason required for rejection')}
            <textarea
              name="reason"
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
        </>
      ) : (
        <p>
          {t('有效期至', 'Expires')} {new Date(item.expires).toLocaleString()}
        </p>
      )}
      {item.state && item.state !== 'PENDING'
        ? text(item.state)
        : review
          ? ['approve', 'reject'].map((op) => (
              <button
                key={op}
                data-op={op}
                disabled={op === 'reject' && !reason.trim()}
                onClick={() =>
                  run(op, {
                    org: item.org,
                    revision: item.revision,
                    ...(op === 'reject' ? { reason: reason.trim() } : {}),
                  })
                }
              >
                {op === 'approve'
                  ? t('审核通过', 'Approve')
                  : t('驳回', 'Reject')}
              </button>
            ))
          : (kind === 'respond'
              ? ['ACCEPTED', 'DECLINED', 'IGNORED']
              : ['ACCEPTED', 'DECLINED']
            ).map((d, i) => (
              <button
                key={d}
                data-op={d}
                onClick={() =>
                  run(kind, { org: item.org, id: item.id, decision: d })
                }
              >
                {
                  [
                    t('接受', 'Accept'),
                    t('拒绝', 'Decline'),
                    t('忽略', 'Ignore'),
                  ][i]
                }
              </button>
            ))}
    </section>
  );
}
export function Enterprise({
  scope,
  notifications,
  matching,
}: {
  scope: string;
  matching?: boolean;
  notifications?: boolean;
}) {
  const { t, text, name } = useCopy();
  const [savedKey, advance] = useState(0);
  const [draft, mark] = useState<Edit>();
  const dirty = !!draft;
  useUnsaved(dirty);
  const [expanded, expand] = useState(false);
  const [home, setHome] = useState<Home>(),
    [selected, select] = useState(''),
    [tab, setTab] = useState('overview');
  const [busy, setBusy] = useState(false),
    [code, setNotice] = useState(''),
    [refresh, changed] = useState(0);
  const notice = !code
    ? ''
    : code === 'confirmed'
      ? t('操作已确认', 'Confirmed')
      : code === 'contact'
        ? t(
            '当前不能发起联系，请重新核对资格。',
            'Contact unavailable. Check access again.',
          )
        : code === '409'
          ? t(
              '版本已变化或操作重复，请刷新核对。',
              'Version changed or action repeated. Refresh to check.',
            )
          : code === '423'
            ? t(
                '已有待回应的邀请，请勿重复提交。',
                'An invitation is already pending.',
              )
            : code === '429'
              ? t(
                  '联系冷却中，请在上次发起十分钟后再试。',
                  'Wait ten minutes after your last invitation.',
                )
              : feedback(new Error(code), t);
  const [page, setPage] = useState(0);
  const [activity, setActivity] = useState<{
    org: string;
    page: number;
    data: Activity;
  }>();
  const lock = useRef(false),
    generation = useRef(0);
  const api = useCallback(
    <T,>(payload: Data) =>
      rpc<T>(
        scope,
        { action: 'enterprise', payload },
        ['home', 'activity'].includes(String(payload.action)) ? 3500 : 12000,
      ),
    [scope],
  );
  const load = useCallback(async () => {
    const ticket = ++generation.current;
    const data = await api<Home>({ action: 'home' });
    if (ticket === generation.current) {
      setHome(data);
      mark((previous) =>
        previous?.owner &&
        !data.orgs.some(
          (o) =>
            o.id === previous.owner &&
            o.role === 'OWNER' &&
            !['DISABLED', 'PENDING'].includes(o.status),
        )
          ? undefined
          : previous,
      );
      setNotice((last) => (last === 'offline' ? '' : last));
    }
  }, [api]);
  useEffect(() => {
    let active = true,
      refused = false;
    async function check() {
      if (refused || document.hidden || lock.current) return;
      try {
        await load();
      } catch (e) {
        if (active) {
          refused = ['401', '403'].includes((e as Error).message);
          setHome(undefined);
          if (refused) mark(undefined);
          setNotice(refused ? (e as Error).message : 'offline');
        }
      }
    }
    void check();
    const timer = setInterval(check, 4000);
    document.addEventListener('visibilitychange', check);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [load, t]);
  const org = home?.orgs.find((o) => o.id === selected);
  const ready = org?.status === 'VERIFIED';
  const items =
    activity?.org === selected && activity.page === page
      ? activity.data
      : undefined;
  useEffect(() => {
    if (!ready || !['saved', 'sent'].includes(tab)) return;
    let live = true,
      seq = 0;
    async function update() {
      const n = ++seq;
      if (document.hidden || !navigator.onLine) {
        setActivity(undefined);
        return;
      }
      try {
        const data = await api<Activity>({
          action: 'activity',
          org: selected,
          page,
        });
        if (live && seq === n) setActivity({ org: selected, page, data });
      } catch (e) {
        if (live && seq === n) {
          setActivity(undefined);
          setNotice((e as Error).message);
        }
      }
    }
    void update();
    const timer = setInterval(update, 4000);
    document.addEventListener('visibilitychange', update);
    window.addEventListener('offline', update);
    window.addEventListener('online', update);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('offline', update);
      window.removeEventListener('online', update);
    };
  }, [api, selected, page, ready, tab, refresh, t]);
  function choose(id: string, view = 'overview', saved = false) {
    if (
      !saved &&
      dirty &&
      !window.confirm(
        t('放弃未保存的企业资料？', 'Discard unsaved company edits?'),
      )
    )
      return;
    mark(undefined);
    if (saved) advance((x) => x + 1);
    expand(false);
    select(id);
    setTab(view);
    setPage(0);
    setActivity(undefined);
    setNotice('');
  }
  async function run(action: string, args: Data = {}) {
    if (lock.current) return;
    lock.current = true;
    generation.current++;
    setBusy(true);
    setNotice('');
    try {
      const result = await api<{ org: string }>({
        action,
        ...args,
        request: crypto.randomUUID(),
      });
      await load();
      if (['create', 'edit'].includes(action))
        choose(result.org, 'profile', true);
      if (['submit', 'disable'].includes(action)) choose(result.org);
      if (action === 'membersReply' && args.decision === 'ACCEPTED')
        choose(result.org);
      if (action === 'leave') choose('');
      setNotice('confirmed');
    } catch (e) {
      setNotice((e as Error).message);
      if (action === 'intent' && (e as Error).message === '403') {
        // Recheck access without disclosing the candidate's block list.
        setNotice('contact');
        try {
          await load();
        } catch (error) {
          setHome(undefined);
          setNotice((error as Error).message);
        }
      } else if (['401', '403'].includes((e as Error).message)) {
        mark(undefined);
        setHome(undefined);
      }
    } finally {
      lock.current = false;
      changed((n) => n + 1);
      setBusy(false);
    }
  }
  function actions(hit: Hit, saved = hit.saved) {
    if (!org || org.role === 'VIEWER') return null;
    const args = { org: org.id, id: hit.id, revision: hit.revision };
    return (
      <div className="s8-row">
        <button
          data-op={saved ? 'unsave' : 'saveTalent'}
          onClick={() => run(saved ? 'unsave' : 'saveTalent', args)}
        >
          {saved ? t('取消收藏', 'Unsave') : t('收藏', 'Save talent')}
        </button>
        {hit.contact && (
          <button data-op="intent" onClick={() => run('intent', args)}>
            {t('模拟联系意向', 'Propose contact')}
          </button>
        )}
      </div>
    );
  }
  const panels = [
    'overview',
    'profile',
    ...(org?.status === 'DISABLED' ? [] : ['members']),
    ...(ready
      ? ['search', 'saved', ...(org?.role === 'VIEWER' ? [] : ['sent'])]
      : []),
    ...(org?.status === 'DISABLED' ? [] : ['settings']),
  ];
  return (
    <div className="s8 hr">
      <header className="s8-row">
        <div>
          <small>
            EXAMPLE CV · {t('隔离体验', 'Isolated preview')} {home?.tag}
          </small>
          <h1>{t('企业工作台', 'Enterprise')}</h1>
        </div>
        <a href="/dashboard">{t('个人工作台', 'Personal workspace')}</a>
        <a href="/dashboard/talent">
          ← {t('个人 · 求职与人才库', 'Personal · Talent pool')}
        </a>
      </header>
      <p>
        {t(
          '仅限虚构资料。模拟邀请不会发送消息或提供联系方式。',
          'Synthetic data only. Invitations send no messages or personal contact information.',
        )}
      </p>
      {!home ? (
        <p role="alert">
          {notice || t('读取中…', 'Loading…')}{' '}
          <a href={code === '401' ? '/login' : '/dashboard'}>
            {code === '401'
              ? t('重新登录', 'Sign in')
              : t('返回个人工作台', 'Personal dashboard')}
          </a>
        </p>
      ) : (
        <fieldset disabled={busy}>
          {org && (
            <button
              className="hr-compact"
              onClick={() => expand(!expanded)}
              aria-expanded={expanded}
            >
              {name(org.profile)} · {t('切换身份', 'Switch')}{' '}
              {expanded ? '−' : '+'}
            </button>
          )}
          <div
            className={'s8-row hr-tools' + (org && !expanded ? ' hr-fold' : '')}
          >
            <label>
              {t('当前身份', 'Workspace')}
              <select
                data-org
                value={org?.id ?? ''}
                onChange={(e) => choose(e.target.value)}
              >
                <option value="">
                  {t('个人 · 邀请', 'Personal · Invitations')}
                </option>
                {home.orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {name(o.profile)} · {text(o.role)}
                  </option>
                ))}
              </select>
            </label>
            <button data-op="new" onClick={() => choose('', 'create')}>
              {t('申请企业身份', 'Apply as company')}
            </button>
            <button data-op="refresh" onClick={() => location.reload()}>
              {t('刷新', 'Refresh')}
            </button>
          </div>
          {!org && tab === 'create' ? (
            <Editor run={run} edit={draft} mark={mark} />
          ) : !org ? (
            <>
              {home.queue.map((x) => (
                <Invitation
                  key={x.id || x.org}
                  item={x}
                  kind="review"
                  run={run}
                />
              ))}
              {home.incoming.map((x) => (
                <Invitation
                  key={x.id || x.org}
                  item={x}
                  kind="membersReply"
                  run={run}
                />
              ))}
              {home.requests.map((x) => (
                <Invitation
                  key={x.id || x.org}
                  item={x}
                  kind="respond"
                  run={run}
                />
              ))}
              {!home.queue.length &&
                !home.incoming.length &&
                !home.requests.length && (
                  <p>
                    {t(
                      '暂无邀请或待审申请。选择已有企业或申请新企业。',
                      'No invitations or reviews. Select or create a company.',
                    )}
                  </p>
                )}
              {home.orgs.map((o) => (
                <button
                  key={o.id}
                  data-company={o.id}
                  onClick={() => choose(o.id)}
                >
                  {name(o.profile)} · {text(o.status)}
                </button>
              ))}
            </>
          ) : (
            <>
              <section className="s8-overview hr-summary">
                <small>{text(org.role)}</small>
                <h2>{name(org.profile)}</h2>
                <span data-company-state={org.status}>
                  {text(org.status)}
                </span>{' '}
                · v{org.revision}{' '}
                {org.expires && ' · ' + new Date(org.expires).toLocaleString()}
                {org.reason && (
                  <p data-reason>
                    {t('驳回原因', 'Review reason')} · {org.reason}
                  </p>
                )}
                {!ready && (
                  <p>
                    {t(
                      '仅有效认证企业可以检索人才。',
                      'Discovery requires current verification.',
                    )}
                  </p>
                )}
              </section>
              {matching && ready && (
                <a
                  href={'/dashboard/matching?org=' + encodeURIComponent(org.id)}
                >
                  {t('岗位需求与人工复核', 'Job drafts and manual review')} →
                </a>
              )}
              <nav className="s8-row">
                {panels.map((k) => (
                  <button
                    key={k}
                    data-panel={k}
                    aria-pressed={tab === k}
                    onClick={() => choose(org.id, k)}
                  >
                    {text(k)}
                  </button>
                ))}
              </nav>
              {tab === 'overview' && (
                <section>
                  <h2>
                    {text('overview')} · {org.members.length}{' '}
                    {t('位成员', 'members')}
                  </h2>
                  <Profile value={org.profile} />
                </section>
              )}
              {tab === 'profile' &&
                (org.role === 'OWNER' &&
                !['DISABLED', 'PENDING'].includes(org.status) ? (
                  <Editor
                    key={org.id + ':' + savedKey}
                    org={org}
                    run={run}
                    edit={draft}
                    mark={mark}
                  />
                ) : (
                  <Profile value={org.profile} />
                ))}
              {tab === 'members' && org.status !== 'DISABLED' && (
                <Members key={org.id} org={org} run={run} tag={home.tag} />
              )}
              {ready && (
                <div hidden={tab !== 'search'}>
                  <Search
                    key={org.id}
                    paused={tab !== 'search'}
                    scope={scope}
                    context={{ org: org.id }}
                    title={text('search')}
                    actions={actions}
                    refresh={refresh}
                  />
                </div>
              )}
              {ready && tab === 'saved' && (
                <>
                  <div className="s8-grid">
                    {items?.saved.slice(0, 12).map((hit) => (
                      <Card
                        key={hit.id}
                        data={hit.fields}
                        contact={hit.contact}
                        full
                      >
                        {actions(hit, true)}
                      </Card>
                    ))}
                  </div>
                  {items && !items.saved.length && (
                    <p>{t('暂无可见收藏', 'No visible bookmarks')}</p>
                  )}
                  {page > 0 && (
                    <button onClick={() => setPage(page - 1)}>
                      {t('上一页', 'Previous')}
                    </button>
                  )}
                  {items && items.saved.length > 12 && (
                    <button onClick={() => setPage(page + 1)}>
                      {t('下一页', 'Next')}
                    </button>
                  )}
                </>
              )}
              {ready && tab === 'sent' && (
                <section>
                  <h2>{t('最近的模拟意向', 'Recent proposals')}</h2>
                  {notifications && org.role !== 'VIEWER' && (
                    <a
                      href={
                        '/dashboard/notifications?org=' +
                        encodeURIComponent(org.id)
                      }
                    >
                      {t('联系记录与撤回', 'History & withdrawal')} →
                    </a>
                  )}
                  {items?.sent.map((s) => (
                    <p key={s.id}>
                      {s.state === 'PENDING'
                        ? s.name || t('匿名人才', 'Anonymous')
                        : t(
                            '回执短号（非人才编号）',
                            'Receipt reference (not a candidate ID)',
                          ) +
                          ' · ' +
                          s.id.slice(0, 8)}{' '}
                      ·{' '}
                      {s.state === 'PENDING'
                        ? t('待回应', 'Awaiting response')
                        : text(s.state)}
                    </p>
                  ))}
                  {items && !items.sent.length && (
                    <p>{t('暂无记录', 'No entries')}</p>
                  )}
                </section>
              )}
              {tab === 'settings' && org.status !== 'DISABLED' && (
                <section>
                  <button
                    className="s8-danger"
                    data-op={org.role === 'OWNER' ? 'disable' : 'leave'}
                    onClick={() => {
                      if (
                        confirm(
                          t(
                            '确认停用企业或退出成员身份？权限将立即关闭。',
                            'Disable or leave this company? Access will end immediately.',
                          ),
                        )
                      )
                        void (org.role === 'OWNER'
                          ? run('disable', {
                              org: org.id,
                              revision: org.revision,
                            })
                          : run('leave', { org: org.id }));
                    }}
                  >
                    {org.role === 'OWNER'
                      ? t('停用企业', 'Disable company')
                      : t('退出企业', 'Leave company')}
                  </button>
                </section>
              )}
            </>
          )}
        </fieldset>
      )}
      <div className="s8-note" role="status">
        {home && (busy ? t('处理中…', 'Working…') : notice)}
      </div>
    </div>
  );
}
