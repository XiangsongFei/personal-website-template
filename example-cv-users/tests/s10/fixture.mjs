import { randomUUID } from 'node:crypto';
import { fixture, profile } from '../s9/fixture.mjs';
import { execute } from '../../scripts/s8/commands.mjs';
import { install, notifications } from '../../scripts/s10/store.mjs';

export async function setup(t, legacy = false) {
  const base = await fixture(t);
  const { db, actors, run, list } = base;
  const start = async () => {
    await install(db);
    await db.sql('UPDATE inbox.runtime SET enabled=true');
  };
  if (!legacy) await start();
  const create = async (tag) => {
    const { org } = await run(tag, 'create', {
      profile: { ...profile, en: 'Studio ' + tag },
    });
    await run(tag, 'submit', { org, revision: 1 });
    await run('R', 'approve', { org, revision: 2 });
    return org;
  };
  const org = await create('B');
  const { site } = await execute(db, actors.A, { action: 'read' });
  const edit = (action, revision, extra = {}) =>
    execute(db, actors.A, {
      action,
      request: randomUUID(),
      site,
      revision,
      ...extra,
    });
  await edit('save', 0, {
    draft: {
      values: { name: 'Synthetic', roles: 'Frontend', projects: 'secret' },
      show: ['roles', 'name'],
      sources: {},
    },
  });
  await edit('confirm', 1, { agree: true, search: true, contact: true });
  const hit = (await list('B', org)).items[0];
  const ref = { org, id: hit.id, revision: hit.revision };
  const send = (tag, action, args = {}) =>
    notifications(db, actors[tag], { action, request: randomUUID(), ...args });
  const mail = (tag, company) =>
    notifications(db, actors[tag], { action: 'mail', org: company, page: 0 });
  return { ...base, org, edit, create, start, ref, send, mail };
}
