import { jsonSQL } from '../s5/postgres-repository.mjs';
import { uuid, deny, exact } from '../../lib/business/protocol.mjs';
import { valid } from '../../lib/matching/model.ts';
export async function match(db, actor, payload) {
  if (!uuid(actor?.id) || !uuid(actor.sid)) deny();
  const routine = ['spaces', 'jobs', 'save'].includes(payload?.action)
    ? 'matching'
    : 'match_results';
  return JSON.parse(
    await db.sql(
      `BEGIN; SET LOCAL statement_timeout='6s';SET LOCAL lock_timeout='2s';
 SET LOCAL request.jwt.claims='{"sub":"${actor.id}","session_id":"${actor.sid}"}';
 SELECT site_api.${routine}(${jsonSQL(payload)}); COMMIT;`,
      's5_gateway',
    ),
  );
}
export async function dispatch(db, actor, cmd) {
  const { action, payload: p } = exact(cmd, ['action', 'payload']);
  const invalid = () => deny('invalid', 400);
  if (action !== 'matching') invalid();
  const fields = {
    spaces: [],
    jobs: ['org'],
    save: ['org', 'job', 'spec', 'request', 'revision'],
    compare: ['spec'],
    find: ['org', 'job', 'revision', 'only', 'page'],
    inspect: ['org', 'job', 'revision', 'id', 'version'],
  };
  if (typeof p?.action !== 'string' || !Object.hasOwn(fields, p.action))
    invalid();
  const named = p.action === 'save' && 'name' in p;
  exact(p, ['action', ...fields[p.action], ...(named ? ['name'] : [])]);
  if (
    named &&
    (typeof p.name !== 'string' ||
      p.name.length > 80 ||
      /[\p{Cc}\p{Cf}@]/u.test(p.name))
  )
    invalid();
  if ('spec' in p && !valid(p.spec)) invalid();
  for (const k of ['org', 'id', 'job', 'request'])
    if (
      k in p &&
      !uuid(p[k]) &&
      !(
        k === 'job' &&
        p.action === 'save' &&
        p.job === null &&
        p.revision === 0
      )
    )
      invalid();
  for (const k of ['revision', 'version', 'page'])
    if (
      k in p &&
      (!Number.isSafeInteger(p[k]) || p[k] < 0 || p[k] > 2147483646)
    )
      invalid();
  if (
    'page' in p &&
    (p.page > 1000 ||
      !Array.isArray(p.only) ||
      p.only.length > 5 ||
      new Set(p.only).size !== p.only.length ||
      !p.only.every((x) =>
        ['skills', 'years', 'roles', 'cities', 'type'].includes(x),
      ))
  )
    invalid();
  try {
    return await match(db, actor, p);
  } catch (error) {
    if (['23505', '55P03'].includes(error.code)) deny('conflict', 409);
    throw error;
  }
}
