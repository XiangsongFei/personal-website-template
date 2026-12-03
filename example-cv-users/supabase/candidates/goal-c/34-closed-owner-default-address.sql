-- Prepare automatic address assignment for the existing candidate visitor route.
-- No hostname is assigned until the independently verified route is activated.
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
    OR NOT EXISTS(SELECT FROM pg_roles WHERE oid=owner_role
        AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit))
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=owner_role)<>1
    OR NOT EXISTS(SELECT FROM pg_auth_members WHERE roleid=owner_role
        AND member='postgres'::regrole AND grantor=10 AND admin_option AND NOT inherit_option AND NOT set_option)
    OR pg_has_role(current_user,owner_role,'USAGE') OR pg_has_role(current_user,owner_role,'SET')
 THEN RAISE EXCEPTION 'OWNER_DEFAULT_ADDRESS_INSTALL_SCOPE'; END IF;
END;
$install$;
GRANT ecv_s3_owner TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
        AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR NOT EXISTS(SELECT FROM site_private.owner_release_runtime
        WHERE singleton AND NOT write_enabled AND NOT read_enabled AND NOT media_enabled)
    OR (SELECT count(*) FROM pg_class
        WHERE oid IN ('site_data.site_domains'::regclass,'site_private.owner_release_runtime'::regclass,
                      'site_private.owner_release_addresses'::regclass)
        AND relowner='ecv_s3_owner'::regrole AND relrowsecurity AND relforcerowsecurity)<>3
    OR EXISTS(SELECT FROM (VALUES
        ('site_api.owner_site_release(uuid,text,jsonb)','ecv_s3_command_writer',
         'dfeb90e8fe8951dbec349ab051f963ea823d1ccd7358ee574a8c35a190186508'),
        ('site_api.read_owner_public_release(text)','ecv_owner_projection_reader',
         '037e9effbb36fa2de222feac9bba434f687ffc7a2495fe4eb19ddeed20a29e79')
    ) expected(signature,owner_name,body_hash)
    WHERE NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(expected.signature)
        AND p.proowner=to_regrole(expected.owner_name) AND p.prosecdef AND p.proconfig=ARRAY['search_path=""']
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=expected.body_hash))
 THEN RAISE EXCEPTION 'OWNER_DEFAULT_ADDRESS_PREDECESSOR'; END IF;
END;
$predecessors$;

SET LOCAL ROLE ecv_s3_owner;
ALTER TABLE site_private.owner_release_runtime ADD COLUMN default_address_verified_at timestamptz;
ALTER TABLE site_private.owner_release_addresses ADD COLUMN automatic boolean NOT NULL DEFAULT false;

CREATE POLICY owner_default_address_trigger_config ON site_private.owner_release_runtime
 FOR SELECT TO ecv_s3_owner USING(singleton);
CREATE POLICY owner_default_address_trigger_insert ON site_private.owner_release_addresses
 FOR INSERT TO ecv_s3_owner WITH CHECK(automatic AND enabled);
GRANT SELECT(default_address_verified_at) ON site_private.owner_release_runtime TO ecv_owner_projection_reader;
GRANT SELECT(automatic) ON site_private.owner_release_addresses TO ecv_owner_projection_reader;
CREATE POLICY owner_default_address_route ON site_private.owner_release_addresses AS RESTRICTIVE
 FOR SELECT TO ecv_s3_command_writer,ecv_owner_projection_reader
 USING(NOT automatic OR EXISTS(SELECT FROM site_private.owner_release_runtime
     WHERE singleton AND default_address_verified_at<=statement_timestamp()));

CREATE FUNCTION site_private.owner_assign_default_address() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE route_verified_at timestamptz;
BEGIN
 IF TG_TABLE_SCHEMA<>'site_data' OR TG_TABLE_NAME<>'site_domains' OR TG_NAME<>'owner_default_address'
    OR TG_OP<>'INSERT' OR TG_WHEN<>'AFTER' OR TG_LEVEL<>'ROW' OR TG_NARGS<>0
 THEN RAISE insufficient_privilege; END IF;

 SELECT default_address_verified_at INTO route_verified_at FROM site_private.owner_release_runtime
 WHERE singleton AND default_address_verified_at<=statement_timestamp();
 IF NEW.is_primary AND route_verified_at IS NOT NULL THEN
  INSERT INTO site_private.owner_release_addresses(site_id,domain_id,hostname,verified_at,enabled,automatic)
  VALUES(NEW.site_id,NEW.id,NEW.slug||'.sites.example-cv.com',route_verified_at,true,true);
 END IF;
 RETURN NULL;
END;
$fn$;
REVOKE ALL ON FUNCTION site_private.owner_assign_default_address() FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE TRIGGER owner_default_address AFTER INSERT ON site_data.site_domains
 FOR EACH ROW EXECUTE FUNCTION site_private.owner_assign_default_address();
RESET ROLE;

DO $closed$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.owner_release_runtime WHERE singleton AND default_address_verified_at IS NULL
        AND NOT write_enabled AND NOT read_enabled AND NOT media_enabled)
    OR EXISTS(SELECT FROM site_private.owner_release_addresses WHERE automatic)
    OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        WHERE p.oid='site_private.owner_assign_default_address()'::regprocedure AND a.grantee<>p.proowner)
 THEN RAISE EXCEPTION 'OWNER_DEFAULT_ADDRESS_MUST_REMAIN_CLOSED'; END IF;
END;
$closed$;
REVOKE ecv_s3_owner FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
