'use client';
import { useState } from 'react';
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
        <fieldset key={k}>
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
  revision: number;
  state: string;
  approved: Criteria | null;
  contact: boolean;
  draft: Criteria | null;
  approvedRevision: number | null;
};
const states: Record<string, [string, string]> = {
  not_joined: ['未加入', 'Not joined'],
  active: ['已授权', 'Active'],
  draft: ['私人草稿', 'Private draft'],
  paused: ['已暂停', 'Paused'],
  withdrawn: ['已退出', 'Withdrawn'],
};
export function Profile({ api }: { api: API }) {
  const t = useText();
  const { data, error } = useRead<Own>(api, { op: 'self' });
  const [edits, edit] = useState<{ revision: number; spec: Criteria }>();
  useUnsaved(!!edits);
  const value = edits?.spec ?? data?.draft ?? empty();
  if (error) return <p role="alert">{feedback(error, t)}</p>;
  if (!data) return <p>{t('读取中…', 'Loading…')}</p>;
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
        {data.approved && (
          <>
            <h3>
              {t('当前可检索版本', 'Currently visible')} · v
              {data.approvedRevision}
            </h3>
            <Facts data={data.approved} />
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
      {data.approved && data.approvedRevision !== revision && (
        <p role="status">
          {t(
            '私人草稿已改变。当前授权版本保持不变。',
            'Your draft has changed. The approved version remains visible.',
          )}
        </p>
      )}
      {data.draft && !edits && (
        <details
          key={revision}
          className="career-group"
          open={!data.approved || data.approvedRevision !== revision}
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
            api={api}
          />
        </details>
      )}
      <details
        className="career-group"
        key={'edit-' + revision}
        data-editing={!!edits}
        open={!data.draft || !!edits}
      >
        <summary>
          {t('私人求职草稿', 'Private career draft')} · v{revision}
        </summary>
        <Picker
          value={value}
          onChange={(spec) =>
            edit({ spec, revision: edits?.revision ?? revision })
          }
        />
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
          disabled={!edits || stale || !valid(value)}
          onClick={async () => {
            if (await api.run({ op: 'saveDraft', revision, spec: value }))
              edit(undefined);
          }}
        >
          {t('保存私人草稿', 'Save private draft')}
        </button>
        {edits && (
          <button onClick={() => edit(undefined)}>
            {t('放弃修改', 'Discard changes')}
          </button>
        )}
      </details>
    </>
  );
}
function Consent({
  api,
  revision,
  draft,
}: {
  api: API;
  revision: number;
  draft: Criteria;
}) {
  const t = useText(),
    [show, set] = useState<string[]>([]),
    [search, allow] = useState(false),
    [contact, choose] = useState(''),
    [agree, accept] = useState(false);
  const preview = empty();
  for (const k of dimensions) if (show.includes(k)) preview[k] = draft[k];
  if (show.includes('years')) preview.years = draft.years;
  return (
    <section>
      <h2>{t('预览展示范围', 'Preview disclosure')}</h2>
      <p>
        {t(
          '仅已认证企业的有效成员可按以下条件检索。仅投影选中项，不提供姓名、邮箱或电话。',
          'Verified organizations can search only the fields below. Names, email and phone are withheld.',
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
      </div>
      <Facts data={preview} />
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
          '确认以上预览并同意第 1 版授权',
          'Approve the preview and consent version 1',
        )}{' '}
        · v{revision}
      </label>
      <button
        data-action="approve"
        disabled={!search || !contact || !agree || !valid(preview)}
        onClick={() =>
          api.run({
            op: 'publishCard',
            show,
            revision,
            preview,
            agree,
            search,
            contact: contact === 'on',
            consentVersion: 1,
          })
        }
      >
        {t('授权当前展示版本', 'Authorize this version')}
      </button>
    </section>
  );
}
