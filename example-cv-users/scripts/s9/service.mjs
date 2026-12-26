import { exact, deny, uuid } from '../../lib/business/protocol.mjs';
import { keys, roles, validCompany } from '../../lib/enterprise/model.ts';
import { directory, command } from './store.mjs';
const bad = () => deny('invalid', 400);
const shapes = {
  home: [],
  create: ['profile'],
  edit: ['org', 'revision', 'profile'],
  submit: ['org', 'revision'],
  approve: ['org', 'revision'],
  reject: ['org', 'revision', 'reason'],
  disable: ['org', 'revision'],
  invite: ['org', 'role', 'tag'],
  role: ['org', 'role', 'tag'],
  remove: ['org', 'tag'],
  leave: ['org'],
  membersReply: ['org', 'decision', 'id'],
  activity: ['org', 'page'],
  saveTalent: ['org', 'revision', 'id'],
  unsave: ['org', 'revision', 'id'],
  intent: ['org', 'revision', 'id'],
  respond: ['org', 'decision', 'id'],
};
export async function dispatch(db, actor, cmd) {
  try {
    if (['search', 'detail'].includes(cmd?.action)) {
      const { org, ...query } = cmd;
      return await directory(db, actor, org, query);
    }
    const { payload } = exact(cmd, ['action', 'payload']);
    if (
      cmd.action !== 'enterprise' ||
      typeof payload?.action !== 'string' ||
      !Object.hasOwn(shapes, payload.action)
    )
      bad();
    const { action } = payload,
      shape = shapes[action];
    exact(payload, [
      'action',
      ...shape,
      ...(['home', 'activity'].includes(action) ? [] : ['request']),
    ]);
    for (const k of ['org', 'id', 'request'])
      if (k in payload && !uuid(payload[k])) bad();
    if (
      action === 'reject' &&
      (typeof payload.reason !== 'string' ||
        !payload.reason.trim() ||
        payload.reason.length > 500)
    )
      bad();
    if ('role' in payload && !roles.includes(payload.role)) bad();
    if (
      'tag' in payload &&
      (typeof payload.tag !== 'string' ||
        !/^([A-Z]|[0-9a-f-]{36})$/.test(payload.tag))
    )
      bad();
    if ('profile' in payload && !validCompany(exact(payload.profile, keys)))
      bad();
    if (
      'page' in payload &&
      (!Number.isInteger(payload.page) ||
        payload.page < 0 ||
        payload.page > 1000)
    )
      bad();
    if (
      'revision' in payload &&
      (!Number.isInteger(payload.revision) ||
        payload.revision < 1 ||
        payload.revision > 2147483647)
    )
      bad();
    if (
      'decision' in payload &&
      !(
        action === 'respond'
          ? ['ACCEPTED', 'DECLINED', 'IGNORED']
          : ['ACCEPTED', 'DECLINED']
      ).includes(payload.decision)
    )
      bad();
    return await command(db, actor, payload);
  } catch (e) {
    if (e.reason === 'S9001') deny('pending', 423);
    if (e.reason === 'S9002') deny('cooldown', 429);
    if (e.code === '23505' && cmd?.payload?.action === 'invite')
      deny('pending', 423);
    if (['23505', '55P03'].includes(e.code)) deny('conflict', 409);
    throw e;
  }
}
