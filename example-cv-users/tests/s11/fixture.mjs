import { setup } from '../s10/fixture.mjs';
import { schema, sql } from '../../scripts/s11/install.mjs';
import { match } from '../../scripts/s11/store.mjs';
import { randomUUID } from 'node:crypto';
export const spec = {
  roles: ['frontend'],
  skills: ['react', 'sql'],
  type: ['full'],
  cities: ['shanghai'],
  years: 2,
};
export async function fixture(t, results = false) {
  const base = await setup(t);
  const { db, actors, org } = base;
  await schema(db);
  await db.sql(sql('02-jobs'));
  if (results) await db.sql(sql('03-results'));
  await db.sql('UPDATE matching.runtime SET enabled=true');
  const call = (tag, p) => match(db, actors[tag], p);
  const save = (p = {}, tag = 'B') =>
    call(tag, {
      action: 'save',
      job: null,
      request: randomUUID(),
      org,
      spec,
      revision: 0,
      ...p,
    });
  return { ...base, call, save };
}
