import { readFileSync } from 'node:fs';
import { jsonSQL } from '../s5/postgres-repository.mjs';
import { uuid, deny } from '../../lib/business/protocol.mjs';
import { query } from '../s8/search.mjs';
const candidate = (file) =>
  readFileSync(
    new URL('../../supabase/candidates/s9/' + file, import.meta.url),
    'utf8',
  );
export const schema =
  "SET ecv.s9_target='isolated-organizations';\n" +
  candidate('01-enterprise.sql');
function session({ id, sid }) {
  if (!uuid(id) || !uuid(sid)) deny();
  return `BEGIN; SET LOCAL statement_timeout='5s'; SET LOCAL lock_timeout='2s';
 SET LOCAL request.jwt.claims='{"sub":"${id}","session_id":"${sid}"}';`;
}
export async function command(db, actor, cmd) {
  try {
    return JSON.parse(
      await db.sql(
        session(actor) + `SELECT site_api.enterprise(${jsonSQL(cmd)});COMMIT;`,
        's5_gateway',
      ),
    );
  } catch (e) {
    // Keep the original conflict contract and provide a machine-readable reason.
    if (['S9001', 'S9002'].includes(e.code))
      throw Object.assign(Error('Contact conflict'), {
        code: 'PT409',
        reason: e.code,
      });
    throw e;
  }
}
export function directorySQL(actor, org, cmd) {
  if (!uuid(org)) deny();
  const sql = query(cmd);
  return {
    start:
      session(actor) +
      `SET LOCAL ecv.s9_org='${org}';DO $$BEGIN PERFORM hr.directory(); END$$;`,
    sql,
  };
}
export async function directory(db, actor, org, cmd) {
  const { start, sql } = directorySQL(actor, org, cmd);
  const rows = JSON.parse(
    await db.sql(
      start +
        `SELECT coalesce(json_agg(r),'[]') FROM (SELECT page.*,page.id IN (SELECT hr.saved()) AS saved FROM (${sql}) page) r; COMMIT;`,
      's8_search',
    ),
  );
  if (cmd.action === 'detail') return rows[0] ?? null;
  return { items: rows.slice(0, 12), more: rows.length > 12 };
}
export const operations =
  "SET ecv.s9_target='isolated-organizations';\n" +
  candidate('02-operations.sql');
