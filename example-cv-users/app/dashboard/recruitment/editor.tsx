'use client';
import { useState, useEffect, useRef } from 'react';
import {
  Narrative,
  DisclosureChoice,
  PrivateText,
  Preferences,
  ConsentHistory,
  type Content,
} from './disclosure';
import {
  reviewDetails,
  detailKeys,
  validPublicLink,
  validDetails,
  type Details,
  type PublicLink,
  type Sources,
  type Section,
} from '../../../lib/recruitment/disclosure';
import {
  type Criteria,
  dimensions,
  terms,
  labels,
  valid,
  empty,
  type Dimension,
} from '../../../lib/matching/model';
import { parseRequirements } from '../../../lib/matching/parser';
import { useText, feedback } from '../talent/shared';
import { type API, useRead } from './use-api';
import { useUnsaved } from '../talent/unsaved';
export function Facts({ data }: { data: Criteria }) {
  const t = useText();
  return (
    <dl className="career-facts">
      {dimensions
        .filter((k) => data[k].length)
        .map((k) => (
          <div key={k}>
            <dt>{t(...labels[k])}</dt>
            <dd>
              {data[k]
                .map((c) => t(terms[k][c][0], terms[k][c][1]))
                .join(' · ')}
            </dd>
          </div>
        ))}
      {data.years !== null && (
        <div>
          <dt>{t(...labels.years)}</dt>
          <dd>{data.years}</dd>
        </div>
      )}
    </dl>
  );
}
export function Picker({
  value,
  onChange,
  job = false,
  block,
}: {
  value: Criteria;
  onChange: (c: Criteria) => void;
  job?: boolean;
  block?: (v: boolean) => void;
}) {
  const t = useText();
  const [prompt, edit] = useState(''),
    [invalid, flag] = useState(false);
  function change(k: Dimension, c: string) {
    const list = value[k].includes(c)
      ? value[k].filter((x) => x !== c)
      : [...value[k], c];
    onChange({ ...value, [k]: list });
  }
  return (
    <>
      {job && (
        <>
          <label>
            {t('用文字描述岗位条件', 'Describe the job requirements')}
            <textarea
              maxLength={500}
              value={prompt}
              onChange={(e) => {
                edit(e.target.value);
                flag(false);
                block?.(!!e.target.value.trim());
              }}
            />
          </label>
          <button
            disabled={!prompt.trim()}
            onClick={() => {
              const parsed = parseRequirements(prompt);
              flag(!parsed);
              if (parsed) {
                onChange(parsed);
                edit('');
                block?.(false);
              }
            }}
          >
            {t('本地解析', 'Parse locally')}
          </button>
          {invalid && (
            <p role="alert">
              {t(
                '无法可靠解析，请修改或清空上方文字。',
                'Cannot parse reliably. Edit or clear the text.',
              )}
            </p>
          )}
        </>
      )}
      {dimensions.map((k) => (
        <fieldset
          key={k}
          id={job ? undefined : 'career-' + k}
          tabIndex={job ? undefined : -1}
        >
          <legend>{t(...labels[k])}</legend>
          <div className="career-choices">
            {Object.entries(terms[k]).map(([id, words]) => (
              <label key={id}>
                <input
                  type="checkbox"
                  data-choice={k + '-' + id}
                  checked={value[k].includes(id)}
                  disabled={!value[k].includes(id) && value[k].length >= 10}
                  onChange={() => change(k, id)}
                />
                {t(words[0], words[1])}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      {job && (
        <label>
          {t('技能条件', 'Skills logic')}
          <select
            value={value.skillMode ?? 'all'}
            onChange={(e) =>
              onChange({
                ...value,
                skillMode: e.target.value === 'any' ? 'any' : 'all',
              })
            }
          >
            <option value="all">{t('全部 · AND', 'All · AND')}</option>
            <option value="any">{t('任一 · OR', 'Any · OR')}</option>
          </select>
        </label>
      )}
      <label>
        {t(...labels.years)}
        <input
          type="number"
          min="0"
          max="30"
          value={value.years ?? ''}
          onChange={(e) =>
            onChange({
              ...value,
              years: e.target.value === '' ? null : Number(e.target.value),
            })
          }
        />
      </label>
    </>
  );
}
type Own = {
  details: Details | null;
  sources: Sources | null;
  changed: Section[];
  disclosure: Details | null;
  website: PublicLink | null;
  updated: string | null;
  revision: number;
  state: string;
  approved: Criteria | null;
  contact: boolean;
  draft: Criteria | null;
  approvedRevision: number | null;
  draftPending?: boolean;
};
const states: Record<string, [string, string]> = {
  not_joined: ['未加入', 'Not joined'],
  active: ['已授权', 'Active'],
  draft: ['私人草稿', 'Private draft'],
  paused: ['已暂停', 'Paused'],
  withdrawn: ['已退出', 'Withdrawn'],
};
// Move focus without changing routes or losing in-memory draft edits.
function jumpTo(id: string) {
  const target = document.getElementById('career-' + id);
  if (!target) return;
  for (let node: HTMLElement | null = target; node; node = node.parentElement) {
    if (node instanceof HTMLDetailsElement) node.open = true;
  }
  const focus =
    target instanceof HTMLDetailsElement
      ? target.querySelector('summary')
      : target;
  focus?.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'start', behavior: 'instant' });
}

export function Profile({ api }: { api: API }) {
  const t = useText();
  const { data, error } = useRead<Own>(api, { op: 'self' });
  const [edits, edit] = useState<Content & { revision: number }>();
  useUnsaved(!!edits);
  const savedAt = useRef<number | null>(null);
  useEffect(() => {
    if (savedAt.current === null || !data || data.revision <= savedAt.current)
      return;
    const savedRevision = savedAt.current + 1;
    savedAt.current = null;
    if (
      !edits &&
      data.revision === savedRevision &&
      !data.changed.length &&
      data.draft
    )
      jumpTo('consent');
  }, [data, edits]);
  const draft: Content = edits ?? {
    spec: data?.draft ?? empty(),
    details: data?.details ?? {},
    sources: data?.sources ?? {},
  };
  const value = draft.spec;
  const clean = Object.fromEntries(
    Object.entries(draft.details)
      .map(([key, v]) => [key, typeof v === 'string' ? v.trim() : v])
      .filter(([, v]) => !!v),
  ) as Details;
  function update(next: Content) {
    if (data) edit({ ...next, revision: edits?.revision ?? data.revision });
  }
  const missing = [
    !value.roles.length ? t('岗位', 'role') : '',
    !value.skills.length ? t('技能', 'skills') : '',
    !value.cities.length ? t('城市', 'city') : '',
    !clean.summary ? t('摘要', 'summary') : '',
    !clean.education ? t('教育', 'education') : '',
    !clean.projects && !clean.experience
      ? t('经历或项目', 'experience or project')
      : '',
  ].filter(Boolean);
  if (error) return <p role="alert">{feedback(error, t)}</p>;
  if (!data) return <p>{t('读取中…', 'Loading…')}</p>;
  const pendingApproval =
    data.draftPending ?? data.approvedRevision !== data.revision;
  const revision = data.revision,
    stale = edits && edits.revision !== revision;
  return (
    <>
      <section className="s8-overview">
        <h2>{t(...states[data.state])}</h2>
        <p>
          {t(
            '仅保存求职条件。加入需另行确认。私人简历、个人网站不会被同步。',
            'Save career preferences privately. Joining requires separate consent. Your résumé and site stay independent.',
          )}
        </p>
        {!data.draft && (
          <p>
            {t(
              '先选岗位或技能，保存后预览。只有明确同意并选中的字段才会展示给已认证企业。',
              'Choose a role or skill, save, then preview. Verified teams see only fields you explicitly approve.',
            )}
          </p>
        )}
        {data.updated && (
          <p>
            {t('上次更新', 'Last updated')} ·{' '}
            <time dateTime={data.updated}>
              {new Date(data.updated).toLocaleString()}
            </time>
          </p>
        )}
        <progress
          className="career-completion"
          max={6}
          value={6 - missing.length}
          aria-label={t('填写进度', 'Profile completion')}
        />
        <details>
          <summary>
            {t('填写进度', 'Profile completion')} · {6 - missing.length}/6
          </summary>
          <p>
            {t(
              '仅提示可补充项目，与录用无关。',
              'Optional suggestions, independent of hiring decisions.',
            )}
            {missing.join(' · ')}
          </p>
        </details>
        <ConsentHistory api={api} />
        {data.approved && (
          <>
            <h3>
              {t('当前可检索版本', 'Currently visible')} · v
              {data.approvedRevision}
            </h3>
            <Facts data={data.approved} />
            <Narrative data={data.disclosure} website={data.website} />
            <p>
              {data.contact
                ? t('允许站内联系', 'Open to in-app contact')
                : t('不接受联系', 'Contact off')}
            </p>
            {data.contact && (
              <button
                onClick={() => api.run({ op: 'revokeContact', revision })}
              >
                {t('撤回联系许可', 'Revoke contact')}
              </button>
            )}
            <button onClick={() => api.run({ op: 'pause', revision })}>
              {t('暂停展示', 'Pause visibility')}
            </button>
          </>
        )}
        {['active', 'paused'].includes(data.state) && (
          <button
            onClick={() => {
              if (
                window.confirm(
                  t(
                    '退出后企业不可检索，私人简历、网站和草稿将保留。确认退出？',
                    'Withdraw from search? Your private résumé, website and draft will be kept.',
                  ),
                )
              )
                void api.run({ op: 'withdraw', revision, agree: true });
            }}
          >
            {t('退出人才库', 'Withdraw')}
          </button>
        )}
      </section>
      {data.approved && pendingApproval && (
        <p role="status">
          {t(
            '私人草稿已改变。当前授权版本保持不变。',
            'Your draft has changed. The approved version remains visible.',
          )}
        </p>
      )}
      {data.changed.length > 0 && (
        <p role="alert">
          {t(
            '私人简历已改动，展示版本未自动更新。重新引用或保留副本后再保存。',
            'Your source changed. Review the copy before saving. The public selection has not changed.',
          )}
        </p>
      )}
      <section
        id="career-start"
        tabIndex={-1}
        className="career-shortcuts"
        aria-label={t('快速定位', 'Jump to section')}
      >
        <h3>{t('完善求职资料', 'Build your profile')}</h3>
        <p>
          {t(
            '先保存私人草稿，再单独预览与授权。',
            'Save privately first. Preview and consent are separate steps.',
          )}
        </p>
        <div>
          {(
            [
              ['source', '简历引用', 'Copy résumé'],
              ['summary', '职业概况', 'Highlights'],
              ['roles', '岗位', 'Roles'],
              ['skills', '技能', 'Skills'],
              ['cities', '城市', 'Cities'],
              ['type', '工作类型', 'Work type'],
              ['preferences', '偏好', 'Preferences'],
              ['save', '保存区', 'Save options'],
            ] as const
          ).map(([id, zh, en]) => (
            <button
              key={id}
              type="button"
              aria-controls={'career-' + id}
              onClick={() => jumpTo(id)}
            >
              {t(zh, en)}
            </button>
          ))}
          {data.draft && !edits && data.changed.length === 0 && (
            <button
              type="button"
              aria-controls="career-consent"
              onClick={() => jumpTo('consent')}
            >
              {t('预览与授权', 'Preview & consent')}
            </button>
          )}
        </div>
      </section>
      {data.draft && !edits && data.changed.length === 0 && (
        <details
          key={revision}
          id="career-consent"
          className="career-group"
          open={!data.approved || pendingApproval}
        >
          <summary>
            {data.approved
              ? t('重新选择展示范围', 'Review disclosure settings')
              : t('加入前预览', 'Preview before joining')}
          </summary>
          <Consent
            key={revision}
            revision={revision}
            draft={data.draft}
            details={data.details ?? {}}
            api={api}
          />
        </details>
      )}
      <details
        className="career-group"
        key={'edit-' + revision}
        data-editing={!!edits}
        open={!data.draft || !!edits || !!data.changed.length}
      >
        <summary>
          {t('私人求职草稿', 'Private career draft')} · v{revision}
        </summary>
        <PrivateText
          api={api}
          draft={draft}
          change={update}
          changed={data.changed}
        />
        <hr />
        <h3>{t('求职方向与技能', 'Roles and skills')}</h3>
        <Picker
          value={value}
          onChange={(spec) => {
            const sources = { ...draft.sources };
            if (spec.skills !== draft.spec.skills) delete sources.skills;
            update({ ...draft, spec, sources });
          }}
        />
        <Preferences
          value={draft.details}
          change={(details) => update({ ...draft, details })}
        />
        <div id="career-save" tabIndex={-1} className="career-save">
          {!valid(value) && (
            <p>
              {t(
                '请选择求职岗位或技能，相关年限可选 0 到 30。',
                'Choose a role or skill. Experience is optional from 0 to 30 years.',
              )}
            </p>
          )}
          {edits && (
            <p role="status">
              {stale
                ? t(
                    '另一窗口已修改，不能覆盖。',
                    'Changed in another window. Overwrite prevented.',
                  )
                : t('有未保存的修改', 'Unsaved changes')}
            </p>
          )}
          <button
            data-action="save"
            disabled={!edits || stale || !valid(value) || !validDetails(clean)}
            onClick={async () => {
              if (
                await api.run({
                  op: 'saveDraft',
                  revision,
                  spec: value,
                  details: clean,
                  sources: draft.sources,
                })
              ) {
                savedAt.current = revision;
                edit(undefined);
              }
            }}
          >
            {t('保存私人草稿', 'Save private draft')}
          </button>
          {edits && (
            <button onClick={() => edit(undefined)}>
              {t('放弃修改', 'Discard changes')}
            </button>
          )}
          <button type="button" onClick={() => jumpTo('start')}>
            {t('返回分组', 'Back to sections')}
          </button>
        </div>
      </details>
    </>
  );
}
function Consent({
  api,
  revision,
  draft,
  details,
}: {
  details: Details;
  api: API;
  revision: number;
  draft: Criteria;
}) {
  const t = useText(),
    [show, set] = useState<string[]>([]),
    [search, allow] = useState(false),
    [contact, choose] = useState(''),
    [agree, accept] = useState(false);
  const [verifySite, loadSite] = useState(false),
    [site, pickSite] = useState<PublicLink>();
  const verified = useRead<{ link: PublicLink | null }>(
    api,
    verifySite ? { op: 'website' } : null,
  );
  const staleSite =
    !!site &&
    (site.url !== verified.data?.link?.url ||
      site.revision !== verified.data?.link?.revision);
  const disclosure = Object.fromEntries(
    detailKeys.filter((k) => show.includes(k)).map((k) => [k, details[k]]),
  ) as Details;
  const issue = reviewDetails(disclosure, site);
  const preview = empty();
  for (const k of dimensions) if (show.includes(k)) preview[k] = draft[k];
  if (show.includes('years')) preview.years = draft.years;
  return (
    <section>
      <h2>{t('预览展示范围', 'Preview disclosure')}</h2>
      <p>
        {t(
          '仅已认证企业的有效成员可查看所选内容。默认匿名，署名文字和网站可能识别你。不会提供账号邮箱和电话。',
          'Only verified teams can view your selection. A name, text or website can identify you. Account contact details stay private.',
        )}
      </p>
      <div className="career-choices">
        {([...dimensions, 'years'] as const)
          .filter((k) =>
            k === 'years' ? draft.years !== null : draft[k].length,
          )
          .map((k) => (
            <label key={k}>
              <input
                data-show={k}
                type="checkbox"
                checked={show.includes(k)}
                onChange={(e) => {
                  accept(false);
                  set(
                    e.target.checked
                      ? [...show, k]
                      : show.filter((v) => v !== k),
                  );
                }}
              />
              {t(...labels[k])}
            </label>
          ))}
        <DisclosureChoice
          details={details}
          show={show}
          select={(v) => {
            accept(false);
            set(v);
          }}
        />
      </div>
      {!verifySite ? (
        <button onClick={() => loadSite(true)}>
          {t('核对已发布的网站', 'Check published website')}
        </button>
      ) : verified.error ? (
        <p role="alert">{feedback(verified.error, t)}</p>
      ) : !verified.data ? (
        <p>{t('核对中…', 'Checking…')}</p>
      ) : verified.data.link && validPublicLink(verified.data.link) ? (
        <label>
          <input
            type="checkbox"
            data-show="website"
            checked={!!site && !staleSite}
            onChange={(e) => {
              accept(false);
              pickSite(e.target.checked ? verified.data!.link! : undefined);
            }}
          />
          {t('展示这个公开网址', 'Disclose this public site')} ·{' '}
          {verified.data.link.url}
        </label>
      ) : (
        <p>{t('暂无已确认的公开网址。', 'No confirmed public site.')}</p>
      )}
      {staleSite && (
        <button
          onClick={() => {
            pickSite(undefined);
            accept(false);
          }}
        >
          {t('网站版本变化，取消旧选择', 'Site changed. Remove old selection')}
        </button>
      )}
      <Facts data={preview} />
      <Narrative data={disclosure} website={staleSite ? undefined : site} />
      {issue && (
        <p role="alert">
          {issue === 'anonymous'
            ? t(
                '文字或网站可能显示身份。请勾选姓名，或仅使用匿名条件。',
                'Select your name to share text or a site, or use anonymous fields only.',
              )
            : t(
                '请先移除联系方式或外链。',
                'Remove contact details and external links first.',
              )}
        </p>
      )}
      <label>
        <input
          type="checkbox"
          name="search"
          checked={search}
          onChange={(e) => {
            accept(false);
            allow(e.target.checked);
          }}
        />
        {t('允许企业检索', 'Allow company search')}
      </label>
      <label>
        {t('站内联系', 'In-app contact')}
        <select
          value={contact}
          name="contact"
          onChange={(e) => {
            accept(false);
            choose(e.target.value);
          }}
        >
          <option value="">{t('请选择', 'Choose')}</option>
          <option value="off">{t('不接受', 'Off')}</option>
          <option value="on">{t('接受', 'On')}</option>
        </select>
      </label>
      <label>
        <input
          type="checkbox"
          name="agree"
          checked={agree}
          onChange={(e) => accept(e.target.checked)}
        />
        {t(
          '确认以上预览并同意第 2 版授权',
          'Approve the preview and consent version 2',
        )}{' '}
        · v{revision}
      </label>
      <button
        data-action="approve"
        disabled={
          !search ||
          !contact ||
          !agree ||
          !!issue ||
          staleSite ||
          !valid(preview)
        }
        onClick={() =>
          api.run({
            op: 'publishCard',
            show: site ? [...show, 'website'] : show,
            disclosure,
            ...(site ? { website: site } : {}),
            revision,
            preview,
            agree,
            search,
            contact: contact === 'on',
            consentVersion: 2,
          })
        }
      >
        {t('授权当前展示版本', 'Authorize this version')}
      </button>
    </section>
  );
}
