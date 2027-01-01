'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { feedback, rpc, useText } from '../talent/shared';
import {
  statusLabels,
  type Inbox as Data,
  type Operation,
  type Receipt,
} from '../../../lib/notifications/model';

export function Inbox({ scope, org }: { scope: string; org?: string }) {
  const t = useText();
  const [page, setPage] = useState(0);
  const [box, setBox] = useState<Data>();
  const [code, setNotice] = useState('');
  const notice =
    code === 'confirmed'
      ? t('操作已确认', 'Confirmed')
      : code
        ? feedback(new Error(code), t)
        : '';
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<Error>();
  const [confirm, setConfirm] = useState<Operation>();
  const lock = useRef(false);
  const seq = useRef(0);
  const [uncertain, setUncertain] = useState<{
    op: Operation;
    request: string;
  } | null>(null);
  const load = useCallback(async () => {
    const n = ++seq.current;
    const data = await rpc<Data>(
      scope,
      {
        action: 'notifications',
        payload: { action: 'mail', page, ...(org ? { org } : {}) },
      },
      3500,
    );
    if (seq.current === n) {
      setBox(data);
      setFailed(undefined);
    }
  }, [scope, page, org]);
  useEffect(() => {
    let active = true;
    async function check() {
      if (!active || lock.current) return;
      if (document.hidden || !navigator.onLine) {
        if (!navigator.onLine) setFailed(new Error('offline'));
        seq.current++;
        setBox(undefined);
        return;
      }
      try {
        await load();
      } catch (error) {
        if (active) {
          setBox(undefined);
          setFailed(error as Error);
          if (['401', '403'].includes((error as Error).message)) active = false;
        }
      }
    }
    void check();
    const timer = setInterval(check, 4000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('offline', check);
    window.addEventListener('online', check);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('offline', check);
      window.removeEventListener('online', check);
    };
  }, [load]);
  async function send(op: Operation) {
    if (lock.current) return;
    lock.current = true;
    seq.current++;
    setBusy(true);
    setNotice('');
    setConfirm(undefined);
    const previous = uncertain;
    const request =
      previous && JSON.stringify(previous.op) === JSON.stringify(op)
        ? previous.request
        : crypto.randomUUID();
    setUncertain({ op, request });
    try {
      await rpc(scope, {
        action: 'notifications',
        payload: { ...op, request },
      });
      await load();
      setUncertain(null);
      setNotice('confirmed');
    } catch (e) {
      const code = (e as Error).message;
      if (
        ['400', '401', '403', '409', '423', '429', 'daily-limit'].includes(code)
      )
        setUncertain(null);
      setNotice(code);
      setBox(undefined);
      setFailed(e as Error);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const pendingSettings =
    confirm?.action === 'settings'
      ? confirm
      : busy && uncertain?.op.action === 'settings'
        ? uncertain.op
        : undefined;
  const personal = !org;
  const navigate = (n: number) => {
    setBox(undefined);
    setPage(n);
    setConfirm(undefined);
  };
  useEffect(() => {
    if (confirm)
      document.querySelector<HTMLButtonElement>('[data-do=cancel]')?.focus();
  }, [confirm]);
  return (
    <div className="s8 inbox">
      <header>
        <small>{t('隔离体验 · 仅站内状态', 'Synthetic · In-app only')}</small>
        <h1>
          {personal
            ? t('联系通知', 'Contact inbox')
            : t('企业联系记录', 'Company contact history')}
        </h1>
        <div className="s8-row">
          {personal?<a href="/dashboard/talent">{t('求职与人才库', 'Talent pool')}</a>:
            <a href="/dashboard/enterprise">{t('企业工作台', 'Enterprise')}</a>}
        </div>
      </header>
      <p>
        {t(
          '仅虚构邀请。接受不会分享邮箱或电话。拒收或停收会取消对应待回应邀请。',
          'Synthetic requests only. Accepting shares no email or phone. Blocking or opting out cancels affected pending requests.',
        )}
      </p>
      {uncertain && !busy && (
        <button
          data-do="reconcile"
          onClick={() => {
            if (uncertain) void send(uncertain.op);
          }}
        >
          {t('以原请求核对', 'Reconcile same request')}
        </button>
      )}
      {failed && !box ? (
        <div role="alert">
          {feedback(failed, t)}{' '}
          <a href={failed.message === '401' ? '/login' : '/dashboard'}>
            {failed.message === '401'
              ? t('重新登录', 'Sign in')
              : t('工作台', 'Dashboard')}
          </a>
        </div>
      ) : !box ? (
        <p>{t('读取中…', 'Loading…')}</p>
      ) : (
        <fieldset disabled={busy}>
          {personal && (
            <section className="s8-overview">
              <h2 data-unread={box.unread}>
                {t('未读', 'Unread')} · {box.unread}
              </h2>
              <button
                data-do="readAll"
                disabled={!box.unread}
                onClick={() => send({ action: 'readAll' })}
              >
                {t('全部标为已读', 'Mark all read')}
              </button>
              {pendingSettings && (
                <p role="status">
                  {busy
                    ? t('正在核对设置…', 'Checking settings…')
                    : t('等待确认停收', 'Awaiting opt-out confirmation')}
                </p>
              )}
              <label className="s8-check">
                <input
                  type="checkbox"
                  name="badges"
                  checked={pendingSettings?.badges ?? box.badges}
                  onChange={(e) =>
                    send({
                      action: 'settings',
                      badges: e.target.checked,
                      accepting: box.accepting,
                    })
                  }
                />
                {t('显示未读徽标', 'Show unread badge')}
              </label>
              <label className="s8-check">
                <input
                  type="checkbox"
                  name="accepting"
                  checked={pendingSettings?.accepting ?? box.accepting}
                  onChange={(e) => {
                    const op = {
                      action: 'settings' as const,
                      badges: box.badges,
                      accepting: e.target.checked,
                    };
                    if (e.target.checked) void send(op);
                    else setConfirm(op);
                  }}
                />
                {t(
                  '允许接收已授权的邀请',
                  'Receive invitations when authorized',
                )}
              </label>
              <p>
                {t(
                  '此开关不会授予人才搜索或联系许可。',
                  'This setting grants neither discovery nor contact permission.',
                )}
              </p>
              {box.blocked.map((b) => (
                <button
                  key={b.org}
                  data-do="unblock"
                  onClick={() => send({ action: 'unblock', org: b.org })}
                >
                  {t('解除拒收', 'Unblock')} · {t(b.company, b.companyEn)}
                </button>
              ))}
            </section>
          )}
          {confirm && (
            <section className="inbox-confirm" role="alert">
              <p>
                {t(
                  '本次操作将终止相应待回应邀请。确认继续？',
                  'This closes the affected pending invitations. Continue?',
                )}
              </p>
              <button data-do="cancel" onClick={() => setConfirm(undefined)}>
                {t('取消', 'Cancel')}
              </button>
              <button data-do="confirm" onClick={() => send(confirm)}>
                {t('确认', 'Confirm')}
              </button>
            </section>
          )}
          {!box.rows.length ? (
            <p>{t('暂无联系记录', 'No contact requests')}</p>
          ) : (
            box.rows.map((row) => (
              <Notice
                key={row.id}
                row={row}
                personal={personal}
                blocked={box.blocked.some((b) => b.org === row.org)}
                send={send}
                setConfirm={setConfirm}
              />
            ))
          )}
          <div className="s8-row">
            <button disabled={!page} onClick={() => navigate(page - 1)}>
              {t('上一页', 'Previous')}
            </button>
            {page + 1}
            <button disabled={!box.more} onClick={() => navigate(page + 1)}>
              {t('下一页', 'Next')}
            </button>
          </div>
        </fieldset>
      )}
      <p role="status">{busy ? t('处理中…', 'Working…') : notice}</p>
    </div>
  );
}

function Notice({
  row,
  personal,
  blocked,
  send,
  setConfirm,
}: {
  row: Receipt;
  personal: boolean;
  blocked: boolean;
  send: (op: Operation) => Promise<void>;
  setConfirm: (op: Operation) => void;
}) {
  const t = useText();
  const pending = row.state === 'PENDING';
  const company = t(row.company, row.companyEn) || row.company || row.companyEn;
  const ref = { org: row.org, id: row.id };

  return (
    <article key={row.id} className="s8-card" data-state={row.state}>
      <div className="s8-row">
        <small>
          {personal && !row.read
            ? t('未读', 'Unread')
            : t('回执短号', 'Receipt reference')}{' '}
          · {row.id.slice(0, 8)}
        </small>
        <span className="s8-tag">
          {t(statusLabels[row.state][0], statusLabels[row.state][1])}
        </span>
      </div>
      <h2>
        {personal ? company : row.name || t('联系记录', 'Contact record')}
      </h2>
      <p>
        {t('创建', 'Created')} ·{' '}
        {new Date(row.created).toLocaleString(t('zh-CN', 'en-US'))}
      </p>
      {pending && (
        <p>
          {t('有效期至', 'Expires')} ·{' '}
          {new Date(row.expires).toLocaleString(t('zh-CN', 'en-US'))}
        </p>
      )}
      <div className="s8-row">
        {pending && personal && !row.read && (
          <button
            data-do="mark"
            onClick={() => send({ action: 'mark', id: row.id })}
          >
            {t('标为已读', 'Mark as read')}
          </button>
        )}
        {pending &&
          personal &&
          (['ACCEPTED', 'DECLINED', 'IGNORED'] as const).map((decision, i) => (
            <button
              key={decision}
              data-do={decision}
              onClick={() => send({ action: 'respond', ...ref, decision })}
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
        {pending && !personal && (
          <button
            data-do="withdraw"
            onClick={() => setConfirm({ action: 'withdraw', ...ref })}
          >
            {t('撤回邀请', 'Withdraw')}
          </button>
        )}
        {personal && !blocked && (
          <button
            data-do="block"
            onClick={() => setConfirm({ action: 'block', org: row.org })}
          >
            {t('拒收该企业', 'Block company')}
          </button>
        )}
      </div>
    </article>
  );
}
