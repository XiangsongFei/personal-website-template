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
function render(upgrade) {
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
  const initial = read('20261226162341_recruitment_private');
  let template = initial;
  let definitions = routines;
  if (upgrade) {
    // The two trigger functions are shared verbatim with a new installation.
    // Keep the original trigger identities and avoid adding a second listener.
    const fences = initial.match(
      /^CREATE FUNCTION cv_recruit\.(?:fence_rollout|leave_cohort)\(\)[\s\S]+?^END \$\$;/gm,
    );
    if (fences?.length !== 2) throw Error('Missing revocation functions');
    template = read('upgrade').replace('-- @fences', () =>
      fences
        .join('\n')
        .replaceAll('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION'),
    );
    definitions = routines.replaceAll(
      'CREATE FUNCTION cv_recruit.',
      'CREATE OR REPLACE FUNCTION cv_recruit.',
    );
  }
  const sql = template
    .replace('-- @columns', () => read('columns'))
    .replace('-- @routines', () => definitions)
    .replace('-- @entry', () => read('entry'))
    .replaceAll('__PROJECT__', TARGET)
    .replace('__EVENT_CONTRACT__', () => read('event-contract'))
    .replaceAll('__VOCAB__', vocab)
    .replaceAll('__PREFERENCES__', pref)
    .replaceAll(
      '__ACTOR__',
      createHash('sha256').update(actor[1]).digest('hex'),
    );
  if (/__\w+__|-- @/.test(sql)) throw Error('Unresolved fragments');
  return sql;
}
export function install() {
  return render(false);
}
export function upgradeFromFirst() {
  return render(true);
}
export function shutdown() {
  return read('shutdown').replaceAll('__PROJECT__', TARGET);
}

// This DDL is intentionally separate from install(). A release operator must
// review the new event dependencies before a rollout can be considered.
export function revocationEvents() {
  return read('events')
    .replaceAll('__PROJECT__', TARGET)
    .replace('__EVENT_CONTRACT__', () => read('event-contract'));
}

export function detachEvents() {
  const body = read('events').split('$fence$');
  if (body.length !== 3) throw Error('Revocation definition drift');
  return read('detach-events')
    .replaceAll('__PROJECT__', TARGET)
    .replace('__EVENT_BODY__', createHash('sha256').update(body[1]).digest('hex'))
    .replace('__EVENT_CONTRACT__', () => read('event-contract'));
}

// Render an offline candidate, never connect. A stale operator must refresh
// the actual rollout inventory before attempting a different transition.
export function stopStage(stage, generation) {
  if (
    !Number.isInteger(stage) ||
    stage < 8 ||
    stage > 13 ||
    !Number.isSafeInteger(generation) ||
    generation < 1
  )
    throw new RangeError('Invalid rollout basis');
  return read('stop-stage')
    .replaceAll('__PROJECT__', TARGET)
    .replaceAll('__STAGE__', String(stage))
    .replaceAll('__GEN__', String(generation));
}

// Role inspection is separate from DDL. A TRIGGER grant does not prove
// ownership or the right to detach a trigger. Never elevate to pass this check.
export function eventReadiness() {
  return read('event-readiness');
}
