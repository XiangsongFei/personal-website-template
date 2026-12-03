-- Independent managed Auth activation. Requires approval for the exact project and window.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
DO $scope$
DECLARE owner_role oid:='ecv_s3_owner'::regrole::oid;
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
    OR current_setting('server_version_num')<>'170011'
    OR NOT EXISTS(SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND rolbypassrls AND NOT rolsuper)
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=owner_role)<>1
    OR EXISTS(SELECT FROM pg_auth_members WHERE roleid=owner_role
       AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR pg_has_role(current_user,owner_role,'USAGE') OR pg_has_role(current_user,owner_role,'SET')
 THEN RAISE EXCEPTION 'OWNER_CREDENTIAL_ACTIVATION_SCOPE'; END IF;
END;
$scope$;
GRANT ecv_s3_owner TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;
DO $predecessor$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
        AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR NOT has_table_privilege('postgres','auth.users','TRIGGER')
    OR NOT EXISTS(SELECT FROM pg_attribute WHERE attrelid='auth.users'::regclass AND attname='encrypted_password'
        AND NOT attisdropped AND atttypid='pg_catalog.varchar'::regtype)
    OR NOT EXISTS(SELECT FROM pg_class WHERE oid='site_credential.owner_credential_watermarks'::regclass
        AND relowner='ecv_s3_owner'::regrole AND relrowsecurity AND relforcerowsecurity)
    OR EXISTS(SELECT FROM (VALUES
       ('site_private.owner_record_credential_change()','ecv_s3_owner',
         '8a0c38b9d11f4620c23b447cca9244981ea0e4c6ef73508106192eb36ad33ff6'),
       ('site_private.auth_source_identity()','postgres',
         '7036ca319e76e3036292eaaca00d0eea6bd48e2e1ac2d961bcccf33b52bc8b0a')
    ) expected(signature,owner_name,body_hash)
    WHERE NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(expected.signature)
       AND p.proowner=to_regrole(expected.owner_name) AND p.prosecdef AND p.proconfig=ARRAY['search_path=""']
       AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=expected.body_hash))
    OR EXISTS(SELECT FROM pg_trigger WHERE tgrelid='auth.users'::regclass AND tgname='ecv_owner_credential_changed')
 THEN RAISE EXCEPTION 'OWNER_CREDENTIAL_ACTIVATION_PREDECESSOR'; END IF;
END;
$predecessor$;

CREATE TRIGGER ecv_owner_credential_changed
 AFTER UPDATE OF encrypted_password ON auth.users FOR EACH ROW
 WHEN (OLD.encrypted_password IS DISTINCT FROM NEW.encrypted_password)
 EXECUTE FUNCTION site_private.owner_record_credential_change();

REVOKE ecv_s3_owner FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
