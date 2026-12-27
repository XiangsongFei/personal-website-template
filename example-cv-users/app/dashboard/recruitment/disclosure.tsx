'use client';
import { useState } from 'react';
import {
  preferences,
  preferenceKeys,
  textKeys,
  labels,
  detailKeys,
  sourceMap,
  validPublicLink,
  type Details,
  type Sources,
  type PublicLink,
  type Section,
  type Preference,
} from '../../../lib/recruitment/disclosure';
import { terms, type Criteria } from '../../../lib/matching/model';
import { split, limit } from '../../../lib/talent/model';
import { useText, feedback } from '../talent/shared';
import { useRead, type API } from './use-api';

export type Content = { spec: Criteria; details: Details; sources: Sources };
export const emptyDetails: Details = {};
const list = (key: Preference): Record<string, readonly [string, string]> =>
  preferences[key];

export function Narrative({
  data,
  website,
  card = false,
}: {
  data: Details | null;
  website?: PublicLink | null;
  card?: boolean;
}) {
  const t = useText();
  if (!data) return null;
  return (
    <div className="career-text">
      {textKeys.map((k) => {
        const text = data[k];
        if (!text || (card && k === 'name')) return null;
        return (
          <div key={k}>
            <strong>{t(...labels[k])}</strong>
            {text.length > 220 ? (
              <details>
                <summary>{t('展开或收起', 'Expand or collapse')}</summary>
                <p>{text}</p>
              </details>
            ) : (
              <p>{text}</p>
            )}
          </div>
        );
      })}
      {preferenceKeys.map((k) =>
        data[k]?.length ? (
          <p key={k}>
            <strong>{t(...labels[k])}</strong> ·{' '}
            {data[k]!.map((code) => t(...list(k)[code])).join(' · ')}
          </p>
        ) : null,
      )}
      {data.name && validPublicLink(website) && (
        <a
          target="_blank"
          rel="noopener noreferrer"
          referrerPolicy="no-referrer"
          href={website.url}
        >
          {t('已授权网站', 'Approved website')} · {website.url}
        </a>
      )}
    </div>
  );
}
export function Preferences({
  value,
  change,
}: {
  value: Details;
  change: (d: Details) => void;
}) {
  const t = useText();
  return (
    <details id="career-preferences" className="career-group">
      <summary>
        {t('行业、语言及工作偏好', 'Industry, languages and preferences')}
      </summary>
      {preferenceKeys.map((k) => (
        <fieldset key={k}>
          <legend>{t(...labels[k])}</legend>
          <div className="career-choices">
            {Object.entries(list(k)).map(([code, words]) => (
              <label key={code}>
                <input
                  type="checkbox"
                  checked={value[k]?.includes(code) ?? false}
                  data-preference={k + '-' + code}
                  onChange={(e) => {
                    const values = value[k] ?? [];
                    const next = e.target.checked
                      ? ['availability', 'status'].includes(k)
                        ? [code]
                        : [...values, code]
                      : values.filter((x) => x !== code);
                    const copy = { ...value };
                    if (next.length) copy[k] = next;
                    else delete copy[k];
                    change(copy);
                  }}
                />
                {t(...words)}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
    </details>
  );
}
function revokeOrigin(refs: Sources, key: string) {
  const copy = { ...refs };
  for (const section of Object.keys(copy) as Section[])
    if (sourceMap[section] === key) delete copy[section];
  return copy;
}
export function PrivateText({
  api,
  draft,
  change,
  changed,
}: {
  api: API;
  draft: Content;
  change: (next: Content) => void;
  changed: Section[];
}) {
  const t = useText();
  const [section, select] = useState<Section>();
  const options = useRead<{
    revision: number;
    items: { locale: string; value: string }[];
  }>(api, section ? { op: 'source', section } : null);
  const [error, showError] = useState(false);
  function copySource(key: Section, revision: number, value: string) {
    const field = sourceMap[key];
    if (
      (field === 'skills' ? draft.spec.skills.length : draft.details[field]) &&
      !window.confirm(
        t('替换当前草稿中的这项内容？', 'Replace this field in your draft?'),
      )
    )
      return;
    const update = { ...draft, sources: { ...draft.sources, [key]: revision } };
    if (field === 'skills') {
      const tokens = split(value).map((s) =>
        s.normalize('NFKC').trim().toLowerCase(),
      );
      const picked = Object.entries(terms.skills)
        .filter(([, words]) =>
          words.some((w) => tokens.includes(w.toLowerCase())),
        )
        .map(([k]) => k);
      if (!picked.length || picked.length > 10) {
        showError(true);
        return;
      }
      update.spec = { ...draft.spec, skills: picked };
    } else
      update.details = {
        ...draft.details,
        [field]: value.trim().slice(0, limit(field)),
      };
    change(update);
    showError(false);
  }
  return (
    <>
      <details id="career-source" className="career-group">
        <summary>
          {t('选择私人简历中的内容', 'Choose from my private résumé')}
        </summary>
        <p>
          {t(
            '只读取你选中的分区。引用副本可编辑，仅手动确认后才会展示。技能仅导入词表中可识别的项目。',
            'Choose one section at a time. Edit the copy and approve it separately. Only recognized skills can be copied.',
          )}
        </p>
        <label>
          {t('来源分区', 'Source section')}
          <select
            name="source"
            value={section ?? ''}
            onChange={(e) => {
              select((e.target.value || undefined) as Section | undefined);
              showError(false);
            }}
          >
            <option value="">{t('请选择', 'Choose')}</option>
            {(Object.keys(sourceMap) as Section[]).map((k) => (
              <option key={k} value={k}>
                {t(...labels[sourceMap[k]])}
              </option>
            ))}
          </select>
        </label>
        {section && (
          <>
            {options.error ? (
              <p role="alert">{feedback(options.error, t)}</p>
            ) : !options.data ? (
              <p>{t('读取中…', 'Loading…')}</p>
            ) : !options.data.items.length ? (
              <p>
                {t(
                  '此分区尚无可用内容。',
                  'No saved entries for this section.',
                )}
              </p>
            ) : (
              options.data.items.map((x, i) => (
                <button
                  key={i}
                  data-copy
                  onClick={() =>
                    copySource(section, options.data!.revision, x.value)
                  }
                >
                  {x.locale} · {x.value}
                </button>
              ))
            )}
          </>
        )}
        {error && (
          <p role="alert">
            {t(
              '请手动选择一至十项可识别技能。',
              'Choose up to ten recognized skills manually.',
            )}
          </p>
        )}
      </details>
      {Object.entries(draft.sources).map(([k, v]) => (
        <p key={k}>
          {t(...labels[sourceMap[k as Section]])} · v{v}
          {changed.includes(k as Section) &&
            t(' · 来源已更新', ' · Source changed')}
          <button
            onClick={() =>
              change({
                ...draft,
                sources: revokeOrigin(draft.sources, sourceMap[k as Section]),
              })
            }
          >
            {t('保留副本并解除引用', 'Keep copy and unlink')}
          </button>
        </p>
      ))}
      <details id="career-summary" className="career-group">
        <summary>{t('署名与职业概况', 'Name and career highlights')}</summary>
        <p>
          {t(
            '这些文字仅可在署名模式下逐项授权。请勿输入电话、邮箱或社交账号。',
            'These fields require separate named consent. Omit contact details and social handles.',
          )}
        </p>
        {textKeys.map((key) => {
          const props = {
            name: 'candidate-' + key,
            maxLength: limit(key),
            value: draft.details[key] ?? '',
            onChange: (e: { target: { value: string } }) => {
              const details = { ...draft.details };
              if (e.target.value) details[key] = e.target.value;
              else delete details[key];
              change({
                ...draft,
                details,
                sources: revokeOrigin(draft.sources, key),
              });
            },
          };
          return (
            <label key={key}>
              {t(...labels[key])}
              {key === 'name' || key === 'title' ? (
                <input {...props} />
              ) : (
                <textarea rows={4} {...props} />
              )}
            </label>
          );
        })}
      </details>
    </>
  );
}
export function DisclosureChoice({
  details,
  show,
  select,
}: {
  details: Details;
  show: string[];
  select: (v: string[]) => void;
}) {
  const t = useText();
  return (
    <>
      {detailKeys
        .filter((k) => details[k])
        .map((k) => (
          <label key={k}>
            <input
              type="checkbox"
              data-show={k}
              checked={show.includes(k)}
              onChange={(e) =>
                select(
                  e.target.checked ? [...show, k] : show.filter((v) => v !== k),
                )
              }
            />
            {t(...labels[k])}
          </label>
        ))}
    </>
  );
}
export function ConsentHistory({ api }: { api: API }) {
  const t = useText(),
    [open, set] = useState(false);
  const { data, error } = useRead<
    {
      action: string;
      stamp: string;
      fields: string[];
      version: number;
      rev: number;
      search: boolean;
      contact: boolean;
    }[]
  >(api, open ? { op: 'consentLog' } : null);
  return (
    <details onToggle={(e) => set(e.currentTarget.open)}>
      <summary>{t('最近授权记录', 'Recent consent history')}</summary>
      {error ? (
        <p role="alert">{feedback(error, t)}</p>
      ) : data?.length === 0 ? (
        <p>{t('暂无授权', 'No consent records')}</p>
      ) : (
        data?.map((row) => (
          <p key={row.rev}>
            {new Date(row.stamp).toLocaleString()} · v{row.rev} ·{' '}
            {row.search
              ? t('可检索', 'Searchable')
              : row.action === 'pause'
                ? t('暂停', 'Paused')
                : t('退出', 'Withdrawn')}
            {' · '}
            {row.contact
              ? t('允许站内联系', 'Contact allowed')
              : t('不接受联系', 'Contact off')}{' '}
            · {t('授权版本', 'Consent version')} {row.version}
            <br />
            {row.fields
              .filter((k) => Object.hasOwn(labels, k))
              .map((k) => t(...labels[k as keyof typeof labels]))
              .join(' · ')}
          </p>
        ))
      )}
    </details>
  );
}
