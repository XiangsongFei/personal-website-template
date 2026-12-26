import { randomUUID } from 'node:crypto';
import { database } from '../../scripts/s8/database.mjs';
import {
  schema,
  operations,
  command,
  directory,
} from '../../scripts/s9/store.mjs';
import { postgresRepository } from '../../scripts/s5/postgres-repository.mjs';
export const profile = {
  zh: '合成星图',
  en: 'Example Atlas',
  industry: 'Design',
  city: '杭州',
  size: '10–49',
  about: 'Synthetic studio',
  responsibility: '招聘负责人',
  website: 'https://atlas.example.invalid',
};
export async function fixture(t) {
  const actors = Object.fromEntries(
    [...'ABCDEFR'].map((tag) => [tag, { id: randomUUID(), sid: randomUUID() }]),
  );
  const db = await database([actors.A.id, actors.B.id]);
  t.after(() => db.close());
  await db.sql(schema);
  await db.sql(operations);
  for (const [tag, actor] of Object.entries(actors)) {
    await db.sql(`INSERT INTO site_data.sites(owner_auth_user_id) VALUES('${actor.id}') ON CONFLICT DO NOTHING;
 INSERT INTO hr.people VALUES('${actor.id}','${tag}');`);
    await postgresRepository(db).register(actor);
  }
  await db.sql(
    `UPDATE talent.runtime SET enabled=true;UPDATE hr.runtime SET enabled=true,reviewer='${actors.R.id}'`,
  );
  const run = (tag, action, args = {}) =>
    command(db, actors[tag], { action, request: randomUUID(), ...args });
  const list = (tag, org) =>
    directory(db, actors[tag], org, { action: 'search', filters: {}, page: 0 });
  return { db, actors, run, list };
}
