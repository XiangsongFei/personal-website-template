import { rpc, install } from './store.mjs';
import { uuid, deny, exact } from '../../lib/business/protocol.mjs';
import { matchingApp } from '../s11/app.mjs';
const shapes = {
  list: [],
  receipt: ['request'],
  view: ['task'],
  create: ['goal', 'jd', 'job', 'jobRevision'],
  edit: ['jd'],
  confirm: ['human'],
  pause: [],
  resume: [],
  cancel: ['human'],
  find: ['page', 'only'],
  inspect: ['id', 'version'],
  prepare: ['id', 'version', 'text'],
  execute: ['human', 'proposal'],
};
const bad = () => deny('invalid', 400);
export async function dispatch(db, actor, cmd) {
  const { action, payload: p } = exact(cmd, ['action', 'payload']);
  if (
    action !== 'agent' ||
    typeof p?.op !== 'string' ||
    !Object.hasOwn(shapes, p.op)
  )
    bad();
  const mutation = !['list', 'receipt', 'view', 'find', 'inspect'].includes(
    p.op,
  );
  exact(p, [
    'op',
    'org',
    ...shapes[p.op],
    ...(['list', 'receipt', 'view', 'create'].includes(p.op)
      ? []
      : ['task', 'revision']),
    ...(mutation ? ['request'] : []),
  ]);
  for (const k of ['org', 'id', 'task', 'request', 'proposal', 'job'])
    if (k in p && !uuid(p[k])) bad();
  for (const k of ['revision', 'jobRevision', 'version'])
    if (k in p && (!Number.isInteger(p[k]) || p[k] < 1 || p[k] > 2147483646))
      bad();
  for (const [k, max] of [
    ['goal', 120],
    ['jd', 4000],
    ['text', 600],
  ]) {
    if (
      k in p &&
      (typeof p[k] !== 'string' ||
        !p[k].trim() ||
        p[k].length > max ||
        /[\p{Cf}@]|https?:|(?:\d[ .-]*){7}/iu.test(p[k].normalize('NFKC')))
    )
      bad();
  }
  if ('human' in p && p.human !== true) bad();
  if (
    p.op === 'find' &&
    (!Number.isInteger(p.page) ||
      p.page < 0 ||
      p.page > 1000 ||
      !Array.isArray(p.only) ||
      p.only.length > 5 ||
      !p.only.every((k) =>
        ['roles', 'skills', 'type', 'cities', 'years'].includes(k),
      ))
  )
    bad();
  try {
    return await rpc(db, actor, p);
  } catch (e) {
    if (['PT409', '55P03', '23505'].includes(e.code)) deny('conflict', 409);
    if (e.code === 'P0013') deny('quota', 429);
    if (['S9002', 'S9003'].includes(e.code)) deny('limit', 429);
    if (e.code === 'S9001') deny('pending', 423);
    throw e;
  }
}
export const agentApp = (port, count = 30, platform) =>
  matchingApp(port, count, {
    platform,
    dispatch,
    async prepare(db, auth) {
      await install(db);
      await db.sql('UPDATE recruiting.runtime SET enabled=true');
      if (platform) await platform.prepare(db, auth);
    },
  });
