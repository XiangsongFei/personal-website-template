'use client';
import { useCallback, type ReactNode } from 'react';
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
  return useCallback(
    (zh: string, en: string) => (locale === 'zh' ? zh : en),
    [locale],
  );
}
export async function rpc<T>(
  scope: string,
  body: object,
  timeout = 12000,
): Promise<T> {
  const response = await fetch('/api/talent', {
    method: 'POST',
    signal: AbortSignal.timeout(timeout),
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      'X-Workspace-Draft-Scope': scope,
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    // Finish the bounded local error response without displaying its contents.
    if (response.status === 429) {
      const problem = await response.json();
      if (
        problem &&
        typeof problem === 'object' &&
        'error' in problem &&
        (problem.error === 'daily-limit' || problem.error === 'quota')
      )
        throw new Error(problem.error);
    } else await response.arrayBuffer();
    throw new Error(String(response.status));
  }
  return response.json();
}
export function feedback(error: unknown, t: ReturnType<typeof useText>) {
  switch ((error as Error).message) {
    case 'daily-limit':
      return t(
        '本次联系达到频率限制，请稍后再试。',
        'Contact limit reached. Try later.',
      );
    case '423':
      return t('已有待回应的邀请。', 'An invitation is already pending.');
    case '429':
      return t(
        '联系冷却中，请在上次发起十分钟后再试。',
        'Wait ten minutes after the last invitation.',
      );
    case '409':
      return t(
        '版本或账户已变化，请刷新后重新核对。',
        'Version or account changed. Reload and review.',
      );
    case '401':
      return t('登录已过期，请重新登录。', 'Session expired. Sign in again.');
    case '403':
      return t(
        '当前账户没有此操作权限。请核对工作区或联系管理员。无需重复登录。',
        'Access unavailable. Check your workspace or ask an administrator. Signing in again is unnecessary.',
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
export function Card({
  data,
  full = false,
  contact,
  children,
}: {
  data: Values;
  full?: boolean;
  contact?: boolean;
  children?: ReactNode;
}) {
  const t = useText();
  const card: Field[] = ['cities', 'type', 'availability'];
  return (
    <article className="s8-card">
      <small>{data.name || t('匿名人才', 'Anonymous')}</small>
      <h3>{data.title || data.roles || t('人才资料', 'Talent profile')}</h3>
      {data.summary &&
        (full || Array.from(data.summary).length <= 120 ? (
          <p className="s8-description">{data.summary}</p>
        ) : (
          <details className="s8-description">
            <summary>
              <span className="s8-clamp">
                {Array.from(data.summary).slice(0, 120).join('')}…
              </span>
              <span className="s8-expand">
                {t('展开完整摘要', 'Show full summary')}
              </span>
              <span className="s8-collapse">
                {t('收起摘要', 'Collapse summary')}
              </span>
            </summary>
            <p>{data.summary}</p>
          </details>
        ))}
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
      {contact !== undefined && (
        <p className="s8-contact">
          {contact
            ? t('接受站内联系', 'Open to in-app contact')
            : t('暂不接受联系', 'Not accepting contact')}
        </p>
      )}
      {children}
    </article>
  );
}
