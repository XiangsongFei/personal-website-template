import { taskFixture } from '../s12/fixture.mjs';
import { platform, sql } from '../../scripts/s13/store.mjs';
import { randomUUID } from 'node:crypto';
export async function setup(t) {
  const base = await taskFixture(t);
  const { actors, db } = base;
  actors.O = { id: randomUUID(), sid: randomUUID() };
  await db.sql(
    `INSERT INTO site_data.sites(owner_auth_user_id) VALUES('${actors.O.id}');INSERT INTO hr.people(uid,tag) VALUES('${actors.O.id}','O');INSERT INTO site_private.local_sessions VALUES('${actors.O.id}','${actors.O.sid}',now()+interval '1 hour')`,
  );
  for (const file of ['01-plans', '02-service', '03-operations'])
    await db.sql(sql(file));
  await db.sql(
    `UPDATE platform.runtime SET enabled=true,operator_id='${actors.O.id}';UPDATE recruiting.runtime SET enabled=true`,
  );
  const send = (tag, op, data = {}) =>
    platform(db, actors[tag], { op, request: randomUUID(), ...data });
  return { ...base, sendPlatform: send };
}
