-- Stop the scoped S3 probe while preserving its observations and historical S3 rows.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL createrole_self_grant = '';
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '20s';

DO $target$
BEGIN
  IF current_database() <> 'postgres' OR session_user <> 'postgres' OR current_user <> session_user
    OR current_setting('server_version_num') <> '170012'
    OR NOT EXISTS (SELECT FROM site_private.business_runtime WHERE singleton
      AND project_ref = 'vellypyadcxkvqftsbrg' AND auth_issuer = 'https://vellypyadcxkvqftsbrg.supabase.co/auth/v1')
    OR NOT EXISTS (SELECT FROM pg_roles WHERE oid = 10 AND rolname = 'supabase_admin' AND rolsuper)
    OR EXISTS (SELECT FROM pg_auth_members WHERE roleid = 'ecv_s3_owner'::regrole AND member = 'postgres'::regrole
      AND (grantor <> 10 OR NOT admin_option OR inherit_option OR set_option))
  THEN RAISE EXCEPTION 'S3_R3_CLOSE_SCOPE'; END IF;
END;
$target$;

GRANT ecv_s3_owner TO postgres WITH ADMIN FALSE, INHERIT TRUE, SET TRUE GRANTED BY postgres;
ALTER ROLE goal_c_r3_probe_api NOLOGIN PASSWORD NULL;
ALTER ROLE goal_c_r3_probe_registrar NOLOGIN PASSWORD NULL;
ALTER ROLE goal_c_r3_probe_verifier NOLOGIN PASSWORD NULL;
REVOKE goal_c_r3_probe_request FROM goal_c_r3_probe_api;
UPDATE site_private.proof_generations g SET revoked_at = clock_timestamp()
WHERE g.revoked_at IS NULL AND g.key_id ~ '^goal-c-s3-r3-[a-f0-9]{16}$'
  AND EXISTS (SELECT FROM goal_c_r3_private.scope b WHERE b.key_id = g.key_id);
DELETE FROM goal_c_r3_private.scope;

DO $restore_legacy$
DECLARE
  function_oid oid := 'site_private.auth_source_identity()'::regprocedure;
  definition text := pg_get_functiondef(function_oid);
  branch constant text := E' IF session_user = \'goal_c_r3_probe_api\' THEN\n'
    || E'  RETURN QUERY SELECT x.uid, x.sid FROM goal_c_r3_private.session_identity() x;\n'
    || E'  RETURN;\n END IF;\n';
  old_hash constant text := '1bf453cfc0dd9790312167c963c657885510670e49a50e273ca9197848328f40';
BEGIN
  IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = function_oid) = old_hash
  THEN RETURN; END IF;
  IF length(definition) - length(replace(definition, branch, '')) <> length(branch)
  THEN RAISE EXCEPTION 'S3_R3_CLOSE_UNEXPECTED_AUTH_BRANCH'; END IF;
  EXECUTE replace(definition, branch, '');
  IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = function_oid) <> old_hash
  THEN RAISE EXCEPTION 'S3_R3_LEGACY_AUTH_RESTORE_MISMATCH'; END IF;
END;
$restore_legacy$;

REVOKE EXECUTE ON FUNCTION site_private.auth_source_identity() FROM goal_c_r3_probe_bootstrap;
REVOKE ecv_s3_owner FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
