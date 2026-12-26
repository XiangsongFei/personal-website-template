import { jsonSQL } from '../s5/postgres-repository.mjs';
import { uuid, deny, exact } from '../../lib/business/protocol.mjs';
import { schema, candidate } from './schema.mjs';

export async function install(db) {
  await db.sql(schema);
  await db.sql(candidate('02-contact.sql'));
  await db.sql(candidate('03-read.sql'));
}
export async function notifications(db, { id, sid }, payload) {
  if (!uuid(id) || !uuid(sid)) deny();
  return JSON.parse(
    await db.sql(
      `BEGIN; SET LOCAL statement_timeout='6s';SET LOCAL lock_timeout='3s';
 SET LOCAL request.jwt.claims='{"sub":"${id}","session_id":"${sid}"}';
 SELECT site_api.notifications(${jsonSQL(payload)});COMMIT;`,
      's5_gateway',
    ),
  );
}
const shapes = {
  badge: [],
  mail: ['page'],
  mark: ['id'],
  readAll: [],
  block: ['org'],
  unblock: ['org'],
  settings: ['badges', 'accepting'],
  withdraw: ['org', 'id'],
  respond: ['org', 'id', 'decision'],
  intent: ['org', 'id', 'revision'],
};
export async function dispatch(db, actor, cmd) {
  const invalid = () => deny('invalid', 400);
  const { action, payload: p } = exact(cmd, ['action', 'payload']);
  if (
    !['notifications', 'enterprise'].includes(action) ||
    typeof p?.action !== 'string' ||
    !Object.hasOwn(shapes, p.action)
  )
    invalid();
  const read = p.action === 'mail';
  exact(p, [
    'action',
    ...shapes[p.action],
    ...(read
      ? 'org' in p
        ? ['org']
        : []
      : p.action === 'badge'
        ? []
        : ['request']),
  ]);
  for (const key of ['org', 'request', 'id'])
    if (key in p && !uuid(p[key])) invalid();
  if (read && (!Number.isSafeInteger(p.page) || p.page < 0 || p.page > 1000))
    invalid();
  if (
    p.action === 'settings' &&
    (typeof p.badges !== 'boolean' || typeof p.accepting !== 'boolean')
  )
    invalid();
  if (
    p.action === 'respond' &&
    !['ACCEPTED', 'DECLINED', 'IGNORED'].includes(p.decision)
  )
    invalid();
  if (
    p.action === 'intent' &&
    (!Number.isSafeInteger(p.revision) ||
      p.revision < 1 ||
      p.revision > 2147483647)
  )
    invalid();
  try {
    return await notifications(db, actor, p);
  } catch (e) {
    if (e.code === 'S9001') deny('pending', 423);
    if (e.code === 'S9002') deny('cooldown', 429);
    if (e.code === 'S9003') deny('daily-limit', 429);
    if (['23505', '55P03'].includes(e.code)) deny('conflict', 409);
    throw e;
  }
}
