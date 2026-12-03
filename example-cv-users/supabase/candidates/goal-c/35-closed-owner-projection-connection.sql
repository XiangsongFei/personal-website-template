-- Prepare the dedicated read-only connection for the visitor projection.
-- The login and all publication gates stay closed.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

DO $install$
DECLARE roles oid[]:=ARRAY['ecv_s3_owner'::regrole::oid,'ecv_owner_projection_reader'::regrole::oid];
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
    OR current_setting('server_version_num')<>'170011'
    OR NOT EXISTS(SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND rolbypassrls AND NOT rolsuper)
    OR (SELECT count(*) FROM pg_roles WHERE oid=ANY(roles) AND NOT
        (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit))<>2
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=ANY(roles))<>2
    OR EXISTS(SELECT FROM pg_auth_members WHERE roleid=ANY(roles)
        AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR EXISTS(SELECT FROM unnest(roles) r(oid)
        WHERE pg_has_role(current_user,r.oid,'USAGE') OR pg_has_role(current_user,r.oid,'SET'))
 THEN RAISE EXCEPTION 'OWNER_PROJECTION_CONNECTION_SCOPE'; END IF;
END;
$install$;
GRANT ecv_s3_owner,ecv_owner_projection_reader TO postgres
 WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
        AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR NOT EXISTS(SELECT FROM site_private.owner_release_runtime WHERE singleton AND NOT write_enabled
        AND NOT read_enabled AND NOT media_enabled AND default_address_verified_at IS NULL)
    OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid='site_api.read_owner_public_release(text)'::regprocedure
        AND p.proowner='ecv_owner_projection_reader'::regrole AND p.prosecdef AND p.proconfig=ARRAY['search_path=""']
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='037e9effbb36fa2de222feac9bba434f687ffc7a2495fe4eb19ddeed20a29e79')
    OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        WHERE p.oid='site_api.read_owner_public_release(text)'::regprocedure AND a.grantee<>p.proowner)
 THEN RAISE EXCEPTION 'OWNER_PROJECTION_CONNECTION_PREDECESSOR'; END IF;
END;
$predecessors$;

CREATE ROLE ecv_owner_projection_login NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
ALTER ROLE ecv_owner_projection_login SET default_transaction_read_only=on;
ALTER ROLE ecv_owner_projection_login SET search_path=pg_catalog;

SET LOCAL ROLE ecv_s3_owner;
GRANT USAGE ON SCHEMA site_api TO ecv_owner_projection_login;
RESET ROLE;
SET LOCAL ROLE ecv_owner_projection_reader;
GRANT EXECUTE ON FUNCTION site_api.read_owner_public_release(text) TO ecv_owner_projection_login;
RESET ROLE;

DO $closed$
DECLARE login_role oid:='ecv_owner_projection_login'::regrole::oid;
BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE oid=login_role AND
        (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit))
    OR EXISTS(SELECT FROM pg_auth_members WHERE member=login_role OR roleid=login_role
        AND (member<>'postgres'::regrole OR grantor<>10
             OR NOT admin_option OR inherit_option OR set_option))
    OR has_schema_privilege(login_role,'site_private','USAGE')
    OR has_schema_privilege(login_role,'site_data','USAGE')
    OR has_schema_privilege(login_role,'site_api','CREATE')
    OR (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='site_api' AND has_function_privilege(login_role,p.oid,'EXECUTE'))<>1
    OR NOT has_function_privilege(login_role,'site_api.read_owner_public_release(text)','EXECUTE')
 THEN RAISE EXCEPTION 'OWNER_PROJECTION_CONNECTION_MUST_REMAIN_CLOSED'; END IF;
END;
$closed$;
REVOKE ecv_s3_owner,ecv_owner_projection_reader FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
