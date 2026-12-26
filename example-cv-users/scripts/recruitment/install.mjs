import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { renderMinimalSave } from '../s36-hosted/render-minimal-save.mjs';
import { TARGET } from '../../lib/config.ts';
import { preferences } from '../../lib/recruitment/disclosure.ts';
import { terms } from '../../lib/matching/model.ts';

const read = (name) =>
  readFileSync(
    new URL(
      '../../supabase/candidates/recruitment/' + name + '.sql',
      import.meta.url,
    ),
    'utf8',
  );
const actor = renderMinimalSave({
  projectRef: TARGET,
  serverVersionNum: 170012,
})
  .install.get('authority.sql')
  .split('$actor$');
export function install() {
  if (actor.length !== 3) throw Error('Authority definition drift');
  const vocab = JSON.stringify(
    Object.fromEntries(
      Object.entries(terms).map(([k, v]) => [k, Object.keys(v)]),
    ),
  );
  if (!/^[a-zA-Z"{}:,[\]]+$/.test(vocab)) throw Error('Unexpected taxonomy');
  const pref = JSON.stringify(
    Object.fromEntries(
      Object.entries(preferences).map(([k, v]) => [k, Object.keys(v)]),
    ),
  );
  if (!/^[a-zA-Z"{}:,[\]]+$/.test(pref)) throw Error('Unexpected preferences');
  const routines = [
    'checks',
    'disclosure',
    'profile',
    'team',
    'organizations',
    'inbox',
    'filters',
    'jobs',
    'tasks',
    'moderation',
    'controls',
    'router',
  ]
    .map(read)
    .join('\n');
  const sql = read('20261226162341_recruitment_private')
    .replace('-- @columns', () => read('columns'))
    .replaceAll('__PREFERENCES__', pref)
    .replace('-- @routines', () => routines)
    .replace('-- @entry', () => read('entry'))
    .replaceAll('__PROJECT__', TARGET)
    .replaceAll('__VOCAB__', vocab)
    .replaceAll('__PREFERENCES__', pref)
    .replaceAll(
      '__ACTOR__',
      createHash('sha256').update(actor[1]).digest('hex'),
    );
  if (/__\w+__|-- @/.test(sql)) throw Error('Unresolved fragments');
  return sql;
}
export function shutdown() {
  return read('shutdown');
}

// This DDL is intentionally separate from install(). A release operator must
// review the new event dependencies before a rollout can be considered.
export function revocationEvents() {
  return read('events').replaceAll('__PROJECT__', TARGET);
}
