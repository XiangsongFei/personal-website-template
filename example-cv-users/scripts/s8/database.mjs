import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { startPostgres } from '../s5/local-postgres.mjs';
import {
  install,
  openPublication,
} from '../../tests/fixtures/s5-pg/install.mjs';
import { jsonSQL } from '../s5/postgres-repository.mjs';
import { uuid } from '../../lib/business/protocol.mjs';
export const migration =
  "SET ecv.s8_target='synthetic-only';\n" +
  readFileSync(
    new URL('../../supabase/candidates/s8/01-talent.sql', import.meta.url),
    'utf8',
  );
export async function database(ids = [randomUUID(), randomUUID()]) {
  const db = await startPostgres({ s8: true });
  try {
    await install(db, ids);
    await openPublication(db);
    await db.sql(migration);
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}
export async function owner(db, { id, sid }, command) {
  if (!uuid(id) || !uuid(sid)) throw Error('Unverified');
  return JSON.parse(
    await db.sql(
      `BEGIN; SET LOCAL statement_timeout='5s';
 SET LOCAL request.jwt.claims='{"sub":"${id}","session_id":"${sid}"}';
 SELECT site_api.talent(${jsonSQL(command)}); COMMIT;`,
      's5_gateway',
    ),
  );
}
