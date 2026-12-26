'use client';
import { useState, useEffect, useEffectEvent, useRef } from 'react';
import {
  empty,
  fields,
  labels,
  limit,
  options,
  missing,
  projection,
  review,
  split,
  type Field,
  type Draft,
  type Profile,
  type Source,
} from '../../../lib/talent/model';
import { Card, rpc, feedback, useText } from './shared';
const states = {
  NOT_JOINED: ['未加入', 'Not joined'],
  DRAFT: ['私人草稿', 'Private draft'],
  ACTIVE: ['已加入', 'Active'],
  PAUSED: ['已暂停', 'Paused'],
  WITHDRAWN: ['已退出', 'Withdrawn'],
} as const;
export function Talent({
  scope,
  enterprise,
}: {
  scope: string;
  enterprise?: boolean;
}) {
  const t = useText();
  const [row, setRow] = useState<Profile>();
  const [draft, setDraft] = useState<Draft>(empty);
  const [sources, setSources] = useState<Source[]>();
  const [busy, setBusy] = useState(false),
    [message, setNotice] = useState('');
  const notice = message.startsWith('error:')
    ? feedback(new Error(message.slice(6)), t)
    : ((
        {
          save: t('已保存私人草稿。', 'Private draft saved.'),
          withdraw: t('已退出，私人草稿保留。', 'Left the pool. Draft kept.'),
          pause: t('展示已暂停', 'Visibility paused'),
          revoke: t('已撤回联系许可', 'Contact permission revoked'),
          confirm: t('已更新授权。', 'Consent updated.'),
        } as Record<string, string>
      )[message] ?? message);
  const [dirty, setDirty] = useState(false);
  const [search, setSearch] = useState(''),
    [contact, setContact] = useState(''),
    [agree, setAgree] = useState(false);
  const [preview, setPreview] = useState(false);
  const [step, setStep] = useState(0);
  const inFlight = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const onFailure = useEffectEvent((error: unknown) =>
    setNotice('error:' + (error as Error).message),
  );
  const recheck = useEffectEvent((p: Profile) => {
    if (row && p.revision !== row.revision) {
      if (dirty) {
        setNotice(
          t(
            '其他页面已更新，请保留本页内容并刷新核对。',
            'Another tab saved changes. Copy your edits before reloading.',
          ),
        );
        return;
      }
      location.reload();
      return;
    }
    setRow(p);
  });
  useEffect(() => {
    if (!dirty) return;
    const leaving = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    const navigate = (e: MouseEvent) => {
      const link =
        e.target instanceof Element
          ? e.target.closest<HTMLAnchorElement>('a[href]')
          : null;
      if (
        !link ||
        link.target === '_blank' ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        e.altKey ||
        e.button !== 0 ||
        e.defaultPrevented
      )
        return;
      e.preventDefault();
      e.stopPropagation();
      if (
        !window.confirm(t('修改未保存，确定离开？', 'Discard unsaved changes?'))
      )
        return;
      // This navigation already has consent. Keep the browser guard for reload/close.
      window.removeEventListener('beforeunload', leaving);
      location.assign(link.href);
    };
    window.addEventListener('beforeunload', leaving);
    document.addEventListener('click', navigate, true);
    return () => {
      window.removeEventListener('beforeunload', leaving);
      document.removeEventListener('click', navigate, true);
    };
  }, [dirty, t]);
  function reset() {
    setSearch('');
    setContact('');
    setAgree(false);
    setPreview(false);
  }
  useEffect(() => {
    let active = true;
    rpc<Profile>(scope, { action: 'read' })
      .then((p) => {
        if (active) {
          setRow(p);
          setDraft(p.draft ?? empty);
        }
      })
      .catch((e) => {
        if (active) onFailure(e);
      });
    const check = () => {
      if (document.hidden) return;
      rpc<Profile>(scope, { action: 'read' })
        .then((p) => {
          if (active) recheck(p);
        })
        .catch((e) => {
          if (active) {
            if (['401', '403'].includes(e.message)) setRow(undefined);
            onFailure(e);
          }
        });
    };
    document.addEventListener('visibilitychange', check);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', check);
    };
  }, [scope]);
  if (!row)
    return (
      <div className="s8" role="status">
        {notice || t('读取中…', 'Loading…')}
        {notice && (
          <p>
            <a href={message === 'error:401' ? '/login' : '/dashboard'}>
              {message === 'error:401'
                ? t('重新登录', 'Sign in')
                : t('返回工作台', 'Back to dashboard')}
            </a>
          </p>
        )}
      </div>
    );
  const active = row.status === 'ACTIVE',
    gaps = missing(draft.values);
  const stale = Object.entries(draft.sources).some(
    ([key, rev]) => row.source?.[key] !== rev,
  );
  const problem = review(draft);
  const warning =
    problem &&
    {
      incomplete: t(
        '请至少展示岗位、标题或技能中的一项。',
        'Show a role, headline or skill.',
      ),
      link: t(
        '仅支持 https://名称.sites.example.test 合成站点。',
        'Only synthetic https://slug.sites.example.test addresses are supported.',
      ),
      privacy: t(
        '请移除联系方式、外链或隐藏字符。',
        'Remove contact details, links or invisible characters.',
      ),
      anonymous: t(
        '姓名隐藏时仅可展示词表中的选项和年限。请取消勾选自由文本与网址。',
        'Anonymous mode allows only listed terms and years. Hide free text and website.',
      ),
    }[problem];
  function change(next: Draft) {
    setDraft(next);
    setDirty(true);
    reset();
    setNotice('');
  }
  function value(key: Field, text: string, source?: Source) {
    change({
      ...draft,
      values: { ...draft.values, [key]: text },
      sources: source
        ? { ...draft.sources, [source.section]: source.revision }
        : draft.sources,
    });
  }
  async function run(action: string) {
    if (!row || busy || inFlight.current) return;
    // React may batch multiple clicks before the disabled attribute commits.
    inFlight.current = true;
    setBusy(true);
    setNotice('');
    try {
      const base = { site: row.site, action };
      if (action === 'sources') {
        setSources(await rpc<Source[]>(scope, base));
        return;
      }
      const values = Object.fromEntries(
        Object.entries(draft.values).map(([k, v]) => [k, v.trim()]),
      );
      await rpc(scope, {
        ...base,
        revision: row.revision,
        request: crypto.randomUUID(),
        ...(action === 'save'
          ? { draft: { ...draft, values } }
          : action === 'confirm'
            ? { agree, contact: contact === 'yes', search: search === 'yes' }
            : {}),
      });
      const next = await rpc<Profile>(scope, { action: 'read' });
      setRow(next);
      if (action === 'save') {
        setDraft(next.draft ?? empty);
        setDirty(false);
      }
      setNotice(action);
      reset();
    } catch (e) {
      setNotice('error:' + (e as Error).message);
      if (['401', '403'].includes((e as Error).message)) setRow(undefined);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  function input(key: Field) {
    const list = options[key === 'title' ? 'roles' : key];
    const text = draft.values[key] ?? '';
    const common = {
      id: 's8-' + key,
      value: text,
      maxLength: limit(key),
      onChange: (e: { target: { value: string } }) =>
        value(key, e.target.value),
    };
    const long = limit(key) > 300;
    return (
      <div key={key} className={long ? 's8-wide' : ''}>
        <div className="s8-row">
          <label htmlFor={common.id}>{t(labels[key][0], labels[key][1])}</label>
          <label className="s8-check">
            <input
              type="checkbox"
              data-show={key}
              checked={draft.show.includes(key)}
              onChange={(e) =>
                change({
                  ...draft,
                  show: e.target.checked
                    ? [...draft.show, key]
                    : draft.show.filter((x) => x !== key),
                })
              }
            />
            {t('展示', 'Show')}
          </label>
        </div>
        {long ? (
          <textarea rows={3} {...common} />
        ) : (
          <input
            type="text"
            {...common}
            inputMode={key === 'years' ? 'numeric' : undefined}
          />
        )}
        {list && (
          <details>
            <summary>{t('多选', 'Choose terms')}</summary>
            <div className="s8-row">
              {list.map((word) => {
                const selected = split(text).includes(word);
                return (
                  <button
                    type="button"
                    key={word}
                    aria-pressed={selected}
                    onClick={() =>
                      value(
                        key,
                        (selected
                          ? split(text).filter((x) => x !== word)
                          : [...split(text), word]
                        ).join(', '),
                      )
                    }
                  >
                    {word}
                  </button>
                );
              })}
            </div>
          </details>
        )}
      </div>
    );
  }
  const yes = (ok: boolean) =>
    ok ? t('允许', 'Allowed') : t('不允许', 'Not allowed');
  const status = t(states[row.status][0], states[row.status][1]);
  return (
    <div className="s8">
      <header className="s8-row">
        <div>
          <small>EXAMPLE CV · {t('合成体验', 'Synthetic preview')}</small>
          <h1>{t('求职与人才库', 'Talent pool')}</h1>
        </div>
        {enterprise && (
          <a href="/dashboard/enterprise">
            {t('企业工作台与邀请', 'Enterprise & invitations')} →
          </a>
        )}
        {row.simulator && (
          <a href="/dashboard/talent/search">
            {t('模拟企业检索', 'Simulated HR search')} →
          </a>
        )}
      </header>
      <p>
        {t(
          '仅用虚构内容。加入和退出都不会修改你的简历或网站。',
          'Use fictional content only. Joining or leaving keeps your résumé and site intact.',
        )}
      </p>
      <dialog ref={dialog} aria-labelledby="leave-title">
        <h2 id="leave-title">
          {t('确认退出人才库？', 'Leave the talent pool?')}
        </h2>
        <p>
          {t(
            '企业将无法检索你。私人简历、网站及人才草稿都将保留。',
            'Discovery will stop. Your private résumé, site and talent draft will be kept.',
          )}
        </p>
        <button onClick={() => dialog.current?.close()}>
          {t('取消', 'Cancel')}
        </button>
        <button
          className="s8-danger"
          onClick={() => {
            dialog.current?.close();
            void run('withdraw');
          }}
        >
          {t('确认退出', 'Confirm withdrawal')}
        </button>
      </dialog>
      <fieldset disabled={busy}>
        <section className="s8-overview">
          <div className="s8-row">
            <h2 data-state={row.status}>{status}</h2>
            <span>
              {t('企业可检索', 'Discoverable')} · {yes(row.search)}
              {' / '}
              {t('站内联系', 'Contact')} · {yes(row.contact)}
            </span>
          </div>
          <p>
            {t('资料完整度', 'Completeness')}{' '}
            {Math.round(((6 - gaps.length) * 100) / 6)}%{' · '}
            {gaps.length
              ? t('可补充 ', 'Missing ') +
                gaps
                  .map((k) =>
                    k === 'experience'
                      ? t('经历或项目', 'Experience or project')
                      : t(labels[k][0], labels[k][1]),
                  )
                  .join(' · ')
              : t('六项已填', 'Six sections filled')}
          </p>
          <progress max={6} value={6 - gaps.length} />
          <p>
            {t('最近更新', 'Updated')} ·{' '}
            {row.updated
              ? new Date(row.updated).toLocaleString(t('zh-CN', 'en-US'))
              : '—'}{' '}
            · v{row.revision}
          </p>
          {active && (
            <details>
              <summary>
                {t('当前授权范围', 'Current disclosure')} · v{row.confirmed} ·{' '}
                {new Date(row.published!).toLocaleString(t('zh-CN', 'en-US'))}
              </summary>
              <Card data={row.fields!} full />
            </details>
          )}
          {(stale ||
            dirty ||
            (row.draft &&
              (!active ||
                fields.some(
                  (key) => row.fields?.[key] !== projection(draft)[key],
                )))) && (
            <p className="s8-warn">
              {stale
                ? t(
                    '引用的私人简历已变更，请重新选择内容。',
                    'Source résumé changed. Review selections.',
                  )
                : dirty
                  ? t('修改未保存', 'Unsaved changes')
                  : t('草稿待确认', 'Draft pending confirmation')}
            </p>
          )}
          <div className="s8-row">
            {active && (
              <button data-action="pause" onClick={() => run('pause')}>
                {t('暂停展示', 'Pause')}
              </button>
            )}
            {row.contact && (
              <button data-action="revoke" onClick={() => run('revoke')}>
                {t('撤回联系许可', 'Revoke contact')}
              </button>
            )}
            {(active || row.status === 'PAUSED') && (
              <button
                data-action="withdraw"
                className="s8-danger"
                onClick={() => dialog.current?.showModal()}
              >
                {t('退出人才库', 'Leave pool')}
              </button>
            )}
          </div>
        </section>
        {row.status === 'NOT_JOINED' && (
          <p>
            {t(
              '快速开始 · 先填期望岗位并勾选展示，再保存和预览。保存不会加入人才库。',
              'Quick start · Pick a role, select Show, save and preview. Saving alone keeps your profile private.',
            )}
          </p>
        )}
        <nav className="s8-steps">
          {[
            t('求职意向', 'Preferences'),
            t('展示资料', 'Profile'),
            t('隐私授权', 'Privacy'),
          ].map((label, i) => (
            <button
              key={i}
              data-step={i}
              aria-pressed={step === i}
              onClick={() => {
                setStep(i);
                if (i !== 2) reset();
              }}
            >
              {i + 1} · {label}
            </button>
          ))}
        </nav>
        <section hidden={step !== 0}>
          <small>01</small>
          <h2>{t('求职意向', 'Preferences')}</h2>
          <p>
            {t(
              '使用逗号分隔多项。仅勾选“展示”的字段可进入预览。',
              'Separate terms with commas. Only checked fields appear in the preview.',
            )}
          </p>
          <div className="s8-grid">{fields.slice(0, 3).map(input)}</div>
          <details className="s8-extra" data-more="preferences">
            <summary>
              {t('行业、时间与其他意向', 'Industry, availability & more')}
            </summary>
            <div className="s8-grid">{fields.slice(3, 8).map(input)}</div>
          </details>
        </section>
        <section hidden={step !== 1}>
          <small>02</small>
          <h2>{t('人才展示资料', 'Talent profile')}</h2>
          <p>
            {t(
              '隐藏姓名时请选择词表选项。请勿填写联系方式，展示网站可能暴露身份。',
              'Use listed terms when anonymous. Omit contact details. Websites may reveal identity.',
            )}
          </p>
          <button data-action="sources" onClick={() => run('sources')}>
            {t('从已保存的简历选择', 'Choose saved résumé text')}
          </button>
          {sources && (
            <div>
              {!sources.length
                ? t('暂无可引用内容', 'No saved text')
                : sources.map((s, i) => (
                    <button
                      className="s8-source"
                      key={i}
                      onClick={() => value(s.key, s.text, s)}
                    >
                      {t(labels[s.key][0], labels[s.key][1])} · {s.text}
                    </button>
                  ))}
            </div>
          )}
          <div className="s8-grid">{fields.slice(8, 12).map(input)}</div>
          <details className="s8-extra" data-more="summary">
            <summary>
              {t(
                '语言、教育、经历、项目与网站',
                'Languages, education, work & links',
              )}
            </summary>
            <div className="s8-grid">{fields.slice(12).map(input)}</div>
          </details>
        </section>
        <section id="s8-consent" hidden={step !== 2}>
          <small>03</small>
          <h2>{t('展示与授权', 'Visibility & consent')}</h2>
          <p>
            {t(
              '只有模拟企业可检索已授权版本。联系许可仅记录偏好，不会发送消息或提供邮箱、电话。暂停和退出立即停止检索。',
              'Only simulated HR can search a confirmed version. Contact is a preference only. No messages, email or phone sharing. Pause or leave to stop discovery.',
            )}
          </p>
          {warning && <p className="s8-warn">{warning}</p>}
          {preview && (
            <>
              <div className="s8-grid">
                <div>
                  <h3>{t('人才卡片', 'Card')}</h3>
                  <Card data={projection(draft)} />
                </div>
                <div>
                  <h3>{t('完整详情', 'Full detail')}</h3>
                  <Card data={projection(draft)} full />
                </div>
              </div>
              {(['search', 'contact'] as const).map((key) => (
                <div key={key} className="s8-row">
                  <span>
                    {key === 'search'
                      ? t('允许企业搜索', 'Allow discovery')
                      : t('允许站内招聘联系', 'Allow in-app contact')}
                  </span>
                  {['yes', 'no'].map((choice) => (
                    <label key={choice} className="s8-check">
                      <input
                        type="radio"
                        name={key}
                        value={choice}
                        checked={
                          (key === 'search' ? search : contact) === choice
                        }
                        onChange={() => {
                          (key === 'search' ? setSearch : setContact)(choice);
                          setAgree(false);
                        }}
                      />
                      {yes(choice === 'yes')}
                    </label>
                  ))}
                </div>
              ))}
              <label className="s8-check">
                <input
                  type="checkbox"
                  id="s8-agree"
                  checked={agree}
                  onChange={(e) => setAgree(e.target.checked)}
                />
                {t(
                  '已核对展示内容，同意按以上范围加入或更新',
                  'I reviewed this version and consent to join or update',
                )}{' '}
                · v{row.revision}
              </label>
              <button
                className="s8-primary"
                data-action="confirm"
                disabled={!agree || !search || !contact}
                onClick={() => run('confirm')}
              >
                {active
                  ? t('确认更新', 'Confirm update')
                  : t('确认加入', 'Confirm & join')}
              </button>
            </>
          )}
        </section>
        {!preview && (
          <div className="s8-actions">
            {dirty && <small>{t('未保存', 'Unsaved')}</small>}{' '}
            <button
              className="s8-primary"
              data-action="save"
              onClick={() => run('save')}
            >
              {t('保存私人草稿', 'Save private draft')}
            </button>
            <button
              data-action="preview"
              disabled={dirty || !row.draft || !!problem}
              onClick={() => {
                setStep(2);
                setPreview(true);
                requestAnimationFrame(() =>
                  document.querySelector('#s8-consent')?.scrollIntoView(),
                );
              }}
            >
              {t('预览已保存版本', 'Review saved version')} · v{row.revision}
            </button>
          </div>
        )}
      </fieldset>
      <div className="s8-note" role="status">
        {busy ? t('处理中…', 'Working…') : notice}
      </div>
    </div>
  );
}
