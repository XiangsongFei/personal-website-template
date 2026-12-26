import { readFileSync } from 'node:fs';
import { jsonSQL } from '../s5/postgres-repository.mjs';
import { uuid, deny } from '../../lib/business/protocol.mjs';
export const sql = (file) =>
  "SET ecv.s12_target='local-agent';\n" +
  readFileSync(
    new URL('../../supabase/candidates/s12/' + file + '.sql', import.meta.url),
    'utf8',
  );
export async function install(db) {
  await db.sql(sql('01-agent'));
  await db.sql(sql('02-tasks'));
}
export async function rpc(db, actor, payload) {
  if (!uuid(actor?.id) || !uuid(actor.sid)) deny();
  return JSON.parse(
    await db.sql(
      `BEGIN;SET LOCAL statement_timeout='6s';SET LOCAL lock_timeout='2s';
 SET LOCAL request.jwt.claims='{"sub":"${actor.id}","session_id":"${actor.sid}"}';
 SELECT site_api.recruiting(${jsonSQL(payload)}); COMMIT;`,
      's5_gateway',
    ),
  );
}
