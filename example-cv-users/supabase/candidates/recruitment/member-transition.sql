-- Isolated rehearsal only. Never run automatically on an existing project.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='10s';
SELECT pg_advisory_xact_lock(3303,5);
DO $gate$
BEGIN
 IF current_setting('ecv.member_access',true) IS DISTINCT FROM 'isolated-__DIRECTION__'
 OR current_user<>'postgres' OR current_user<>session_user OR current_database()<>'postgres'
 OR current_setting('server_version_num')<>'170012'
 OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
 OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND enabled
   AND retired_at IS NULL AND project_ref='__PROJECT__')
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_recruit.run(jsonb)'::regprocedure
   AND proowner='ecv_product_writer'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
   AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='__BEFORE__')
 OR NOT has_function_privilege('ecv_product_request','cv_recruit.run(jsonb)','EXECUTE')
 OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('authenticated','anon','authenticator','service_role')
   AND has_function_privilege(oid,'cv_recruit.run(jsonb)','EXECUTE'))
 OR EXISTS(SELECT FROM pg_roles WHERE rolname='ecv_product_writer'
   AND (rolcanlogin OR rolsuper OR rolbypassrls))
 -- The existing CREATEROLE admin-only membership is not a SET grant.
 -- Never replace it. Reject a preexisting usable role or our own grant.
 OR pg_has_role('postgres','ecv_product_writer','SET')
 OR pg_has_role('postgres','ecv_product_writer','USAGE')
 OR EXISTS(SELECT FROM pg_auth_members WHERE member='postgres'::regrole AND roleid='ecv_product_writer'::regrole
   AND (grantor='postgres'::regrole OR set_option OR inherit_option))
 OR has_schema_privilege('ecv_product_writer','cv_recruit','CREATE')
 OR EXISTS(SELECT FROM pg_class WHERE relnamespace='cv_recruit'::regnamespace
   AND relkind='r' AND (NOT relrowsecurity OR NOT relforcerowsecurity))
 THEN RAISE insufficient_privilege; END IF;
END $gate$;
GRANT ecv_product_writer TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
GRANT CREATE ON SCHEMA cv_recruit TO ecv_product_writer;
SET LOCAL ROLE ecv_product_writer;
-- @replace-router
RESET ROLE;
REVOKE CREATE ON SCHEMA cv_recruit FROM ecv_product_writer RESTRICT;
REVOKE ecv_product_writer FROM postgres GRANTED BY postgres RESTRICT;
DO $post$
BEGIN
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_recruit.run(jsonb)'::regprocedure
   AND proowner='ecv_product_writer'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
   AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='__AFTER__')
 -- The existing CREATEROLE admin-only membership is not a SET grant.
 -- Never replace it. Reject a preexisting usable role or our own grant.
 OR pg_has_role('postgres','ecv_product_writer','SET')
 OR pg_has_role('postgres','ecv_product_writer','USAGE')
 OR EXISTS(SELECT FROM pg_auth_members WHERE member='postgres'::regrole AND roleid='ecv_product_writer'::regrole
   AND (grantor='postgres'::regrole OR set_option OR inherit_option))
 OR has_schema_privilege('ecv_product_writer','cv_recruit','CREATE')
 THEN RAISE insufficient_privilege; END IF;
END $post$;
COMMIT;
