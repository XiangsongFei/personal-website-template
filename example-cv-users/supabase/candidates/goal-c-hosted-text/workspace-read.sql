BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
DO $closed$
BEGIN
 IF current_user<>'postgres' OR session_user<>current_user OR current_database()<>'postgres'
   OR current_setting('server_version_num')<>'170012'
   OR (SELECT count(*) FROM pg_roles WHERE rolname LIKE 'goal_c_r3_probe_%' AND rolcanlogin)<>0
   OR EXISTS(SELECT FROM goal_c_r3_private.scope)
   OR NOT EXISTS(SELECT FROM site_private.business_runtime
       WHERE project_ref='__GOAL_C_PROJECT_REF__' AND NOT enabled AND NOT proof_verifier_ready)
   OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='site_api.get_my_site()'::regprocedure
       AND proowner='ecv_s3_command_writer'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
       AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='4b842a6e004ea5ba234f2f7a1a17aeeae47171126bf5cd0e6a1a13fa2bc536db')
 THEN RAISE EXCEPTION 'UNEXPECTED_HOSTED_WORKSPACE_READ_BASELINE';
 END IF;
END
$closed$;
GRANT ecv_s3_command_writer TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
GRANT USAGE,CREATE ON SCHEMA goal_c_r3_api TO ecv_s3_command_writer;
SET LOCAL ROLE ecv_s3_command_writer;
CREATE FUNCTION goal_c_r3_api.get_my_site() RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $rpc$
 SELECT site_api.get_my_site();
$rpc$;
REVOKE ALL ON FUNCTION goal_c_r3_api.get_my_site() FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION goal_c_r3_api.get_my_site() TO goal_c_r3_probe_request;
RESET ROLE;
REVOKE USAGE,CREATE ON SCHEMA goal_c_r3_api FROM ecv_s3_command_writer;
REVOKE ecv_s3_command_writer FROM postgres GRANTED BY postgres RESTRICT;
DO $acl$
BEGIN
 IF NOT has_function_privilege('goal_c_r3_probe_request','goal_c_r3_api.get_my_site()','EXECUTE')
 OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role',
          'goal_c_r3_probe_verifier','goal_c_r3_probe_registrar','goal_c_r3_probe_api']) AS r(name)
    WHERE has_function_privilege(r.name,'goal_c_r3_api.get_my_site()','EXECUTE'))
 THEN RAISE EXCEPTION 'UNEXPECTED_HOSTED_WORKSPACE_READ_ACL'; END IF;
END
$acl$;
COMMIT;
