'use client';
import { useUiLocale } from '../../_components/ui-locale';
import {
  fields,
  labels,
  split,
  type Field,
  type Values,
} from '../../../lib/talent/model';
export function useText() {
  const { locale } = useUiLocale();
  return (zh: string, en: string) => (locale === 'zh' ? zh : en);
}
export async function rpc<T>(scope: string, body: object): Promise<T> {
  const response = await fetch('/api/talent', {
    method: 'POST',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      'X-Workspace-Draft-Scope': scope,
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}
export function feedback(error: unknown, t: ReturnType<typeof useText>) {
  switch ((error as Error).message) {
    case '409':
      return t(
        '版本或账户已变化，请刷新后重新核对。',
        'Version or account changed. Reload and review.',
      );
    case '401':
    case '403':
      return t(
        '会话过期或权限不足，请重新登录。',
        'Session expired or access denied. Sign in again.',
      );
    case '422':
    case '400':
      return t(
        '未保存，请检查资料、年限及展示范围。',
        'Not saved. Check fields, years and visibility.',
      );
    default:
      return t(
        '网络或服务异常，结果未确认。请刷新核对。',
        'Network or service error. Reload to verify the result.',
      );
  }
}
export function Card({ data, full = false }: { data: Values; full?: boolean }) {
  const t = useText();
  const card: Field[] = ['cities', 'type', 'availability'];
  return (
    <article className="s8-card">
      <small>{data.name || t('匿名人才', 'Anonymous')}</small>
      <h3>{data.title || data.roles || t('人才资料', 'Talent profile')}</h3>
      {data.summary && <p className={full ? '' : 's8-clamp'}>{data.summary}</p>}
      {data.skills && (
        <div className="s8-row">
          {split(data.skills).map((skill, i) => (
            <span className="s8-tag" key={i}>
              {skill}
            </span>
          ))}
        </div>
      )}
      <dl>
        {fields
          .filter(
            (k) =>
              data[k] &&
              !['name', 'title', 'summary', 'website', 'skills'].includes(k) &&
              (full || card.includes(k)),
          )
          .map((k) => (
            <div key={k}>
              <dt>{t(labels[k][0], labels[k][1])}</dt>
              <dd>{data[k]}</dd>
            </div>
          ))}
      </dl>
      {data.website && (
        <a
          rel="noreferrer"
          target="_blank"
          href={
            '/s8-site/' +
            encodeURIComponent(data.website.slice(8).split('.')[0])
          }
        >
          {data.website}
        </a>
      )}
    </article>
  );
}
