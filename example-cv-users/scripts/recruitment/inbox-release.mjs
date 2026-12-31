import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// Only generate the reviewed transaction body. Caller must supply one transaction.
// No connection or authorization enabled here. The original P237 preflight runs too.
export function inboxRelease(direction) {
  if (direction !== 'up' && direction !== 'down') throw Error('DIRECTION');
  const raw = readFileSync(
    new URL('../../supabase/candidates/p237/' + direction + '.review.sql', import.meta.url),
    'utf8',
  );
  const expected = direction === 'up' ? '3fa0edb62d151995a2c8ad41dca5d29f8b23ea178a96b36cc0c07dcf942a79b2' : 'c5380072230c72de0053a698e085ca4792b1eb34f55af652c8b8e39daa9d59c5';
  if (createHash('sha256').update(raw).digest('hex') !== expected) throw Error('P237_CHANGED');
  const from = raw.indexOf('SET LOCAL lock_timeout');
  const replace = raw.indexOf('CREATE OR REPLACE FUNCTION cv_recruit.inbox');
  const end = raw.lastIndexOf('COMMIT;');
  if (from < 0 || replace <= from || end <= replace) throw Error('INVALID_BODY');
  return raw.slice(from, replace) + `
DO $check$
BEGIN
 IF current_user <> 'postgres' OR current_user <> session_user OR current_database() <> 'postgres'
    OR current_setting('server_version_num')::int <> 170012
    OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid='cv_recruit.inbox(uuid,uuid,jsonb)'::regprocedure
        AND proowner='ecv_product_writer'::regrole AND proconfig=ARRAY['search_path=""'] AND NOT prosecdef)
    OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ecv_product_writer' AND NOT rolcanlogin
        AND NOT rolsuper AND NOT rolbypassrls AND NOT pg_has_role(current_user,oid,'SET')
        AND NOT has_schema_privilege(oid,'cv_recruit','CREATE')) THEN
  RAISE EXCEPTION 'INBOX_TARGET_GUARD';
 END IF;
END $check$;
GRANT ecv_product_writer TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
GRANT CREATE ON SCHEMA cv_recruit TO ecv_product_writer;
SET LOCAL ROLE ecv_product_writer;
` + raw.slice(replace, end) + `
RESET ROLE;
REVOKE CREATE ON SCHEMA cv_recruit FROM ecv_product_writer;
REVOKE ecv_product_writer FROM postgres GRANTED BY postgres RESTRICT;
DO $check$
BEGIN
 IF current_user <> session_user OR pg_has_role(current_user,'ecv_product_writer','SET')
    OR has_schema_privilege('ecv_product_writer','cv_recruit','CREATE')
    OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid='cv_recruit.inbox(uuid,uuid,jsonb)'::regprocedure
        AND proowner='ecv_product_writer'::regrole AND proconfig=ARRAY['search_path=""'] AND NOT prosecdef
        AND (strpos(prosrc,'blockedCompanies')>0) IS ${direction === 'up' ? 'TRUE' : 'FALSE'}) THEN
  RAISE EXCEPTION 'INBOX_POSTCONDITION';
 END IF;
END $check$;
`;
}
