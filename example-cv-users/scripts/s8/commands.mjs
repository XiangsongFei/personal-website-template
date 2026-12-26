import {
  BusinessError,
  deny,
  exact,
  uuid,
} from '../../lib/business/protocol.mjs';
import { fields, limit, review } from '../../lib/talent/model.ts';
import { owner } from './database.mjs';

const invalid = () => deny('invalid', 400);
const sourceKeys = {
  profile: 'name',
  introduction: 'summary',
  experience: 'experience',
  education: 'education',
  projects: 'projects',
  skills: 'skills',
};
function draft(input) {
  const { show, values, sources } = exact(input, ['show', 'values', 'sources']);
  if (
    !Array.isArray(show) ||
    show.length !== new Set(show).size ||
    !show.every((k) => fields.includes(k)) ||
    !values ||
    values.constructor !== Object ||
    !sources ||
    sources.constructor !== Object
  )
    invalid();
  for (const [key, value] of Object.entries(values)) {
    if (
      !fields.includes(key) ||
      typeof value !== 'string' ||
      value.length > limit(key) ||
      value !== value.trim() ||
      Array.from(value).some((ch) => ch < ' ' && ch !== '\t' && ch !== '\n') ||
      /[\ud800-\udfff]/u.test(value)
    )
      invalid();
    if (key === 'years' && value && !/^(0|[1-6]?\d|70)$/.test(value)) invalid();
  }
  for (const [key, value] of Object.entries(sources))
    if (
      !Object.hasOwn(sourceKeys, key) ||
      !Number.isSafeInteger(value) ||
      value <= 0
    )
      invalid();
}
export function snippets(rows) {
  const items = [];
  for (const [section, { content, revision }] of Object.entries(rows)) {
    if (!Object.hasOwn(sourceKeys, section)) continue;
    const key = sourceKeys[section];
    for (const entry of content.entries ?? [content]) {
      for (const locale of ['zh', 'en']) {
        const value = entry.translations?.[locale];
        if (!value) continue;
        const text = (
          typeof value === 'string'
            ? value
            : section === 'profile'
              ? value.name
              : section === 'skills'
                ? value.items
                : [
                    value.title,
                    value.program,
                    value.organization,
                    value.description,
                  ]
                    .filter(Boolean)
                    .join(' · ')
        )?.trim();
        if (text)
          items.push({
            section,
            key,
            text: text.slice(0, limit(key)),
            revision,
          });
      }
    }
  }
  return items;
}
export async function execute(db, actor, cmd, simulator = false) {
  const call = (c) => owner(db, actor, c);
  if (cmd?.action === 'read') {
    exact(cmd, ['action']);
    return { ...(await call(cmd)), simulator };
  }
  if (cmd?.action === 'sources') {
    exact(cmd, ['action', 'site']);
    if (!uuid(cmd.site)) invalid();
    return snippets(await call(cmd));
  }
  const base = ['action', 'site', 'revision', 'request'];
  if (
    !uuid(cmd?.site) ||
    !uuid(cmd.request) ||
    !Number.isSafeInteger(cmd.revision) ||
    cmd.revision < 0
  )
    invalid();
  switch (cmd.action) {
    case 'save':
      exact(cmd, [...base, 'draft']);
      draft(cmd.draft);
      break;
    case 'confirm': {
      exact(cmd, [...base, 'agree', 'search', 'contact']);
      if (
        cmd.agree !== true ||
        typeof cmd.search !== 'boolean' ||
        typeof cmd.contact !== 'boolean'
      )
        invalid();
      const row = await call({ action: 'read' });
      if (row.site !== cmd.site) deny();
      if (cmd.revision > row.revision) deny('conflict', 409);
      if (row.revision === cmd.revision) {
        if (!row.draft) invalid();
        draft(row.draft);
        const problem = review(row.draft);
        if (problem) deny(problem, 422);
      }
      break;
    }
    case 'revoke':
    case 'pause':
    case 'withdraw':
      exact(cmd, base);
      break;
    default:
      invalid();
  }
  return { revision: await call(cmd) };
}
export function failure(error) {
  const status =
    error instanceof BusinessError
      ? error.status
      : ({ PT409: 409, 42501: 403, 22023: 400, P0002: 403 }[error.code] ?? 503);
  if (status === 503)
    console.error('S8 database unavailable', error.code ?? error.name);
  return Response.json(
    {
      error:
        status === 422 ||
        (status === 429 && ['quota', 'daily-limit'].includes(error.code))
          ? error.code
          : 'unavailable',
    },
    { status },
  );
}
