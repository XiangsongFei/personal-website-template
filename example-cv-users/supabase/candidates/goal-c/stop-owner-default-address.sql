-- Stop automatic default-address allocation and visibility.
-- Keep existing address records, snapshots and independent release controls.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

DO $install$
DECLARE owner_role oid:='ecv_s3_owner'::regrole::oid;
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
    OR current_setting('server_version_num')<>'170011'
    OR NOT EXISTS(SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND rolbypassrls AND NOT rolsuper)
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=owner_role)<>1
    OR NOT EXISTS(SELECT FROM pg_auth_members WHERE roleid=owner_role
        AND member='postgres'::regrole AND grantor=10 AND admin_option AND NOT inherit_option AND NOT set_option)
    OR pg_has_role(current_user,owner_role,'USAGE') OR pg_has_role(current_user,owner_role,'SET')
 THEN RAISE EXCEPTION 'OWNER_DEFAULT_ADDRESS_STOP_SCOPE'; END IF;
END;
$install$;
GRANT ecv_s3_owner TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;
LOCK TABLE site_data.site_domains IN SHARE ROW EXCLUSIVE MODE;

DO $stop$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton
        AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
 THEN RAISE EXCEPTION 'OWNER_DEFAULT_ADDRESS_STOP_PREDECESSOR'; END IF;
 UPDATE site_private.owner_release_runtime SET default_address_verified_at=NULL WHERE singleton;
 IF NOT FOUND THEN RAISE EXCEPTION 'OWNER_DEFAULT_ADDRESS_STOP_PREDECESSOR'; END IF;
END;
$stop$;

REVOKE ecv_s3_owner FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
