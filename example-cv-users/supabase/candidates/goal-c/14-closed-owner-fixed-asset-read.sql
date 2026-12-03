-- J9 candidate. Install closed after the owner-scoped file metadata stage.
-- The trusted internal API transport is admitted separately.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

DO $deployment_scope$
DECLARE prior_roles oid[]:=ARRAY[
  'ecv_s3_owner'::regrole::oid,'ecv_s3_authz_reader'::regrole::oid,'ecv_s3_grant_writer'::regrole::oid];
BEGIN
 IF current_database()<>'postgres' OR current_user<>'postgres' OR session_user<>current_user
    OR current_setting('server_version_num')<>'170011'
    OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    OR NOT EXISTS (SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper)
    OR (SELECT count(*) FROM pg_roles WHERE oid=ANY(prior_roles)
        AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit))<>3
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=ANY(prior_roles))<>3
    OR EXISTS (SELECT FROM pg_auth_members WHERE roleid=ANY(prior_roles)
        AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR EXISTS (SELECT FROM unnest(prior_roles) r(oid)
        WHERE pg_has_role(current_user,r.oid,'USAGE') OR pg_has_role(current_user,r.oid,'SET'))
 THEN RAISE EXCEPTION 'OWNER_ASSET_DEPLOYMENT_SCOPE'; END IF;
END;
$deployment_scope$;

GRANT ecv_s3_owner,ecv_s3_authz_reader,ecv_s3_grant_writer TO postgres
  WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS (SELECT FROM site_private.business_runtime WHERE singleton
        AND NOT enabled AND NOT proof_verifier_ready
        AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='site_private' AND c.relname IN ('s49_asset_runtime','s49_files','s49_ready_files')
          AND c.relowner='ecv_s3_owner'::regrole AND c.relrowsecurity AND c.relforcerowsecurity)<>3
    OR EXISTS (
       SELECT FROM (VALUES
        ('site_private.auth_source_identity()', 'postgres', 'ab1c79fb8a312c259ee72a33048a262453f4b7cf1ab10e2e706483a75f6d28d2'),
        ('site_private.lock_business_qualification()', 'ecv_s3_grant_writer', '325f872316c35321a81ba343321dfda9143074fa035b9f4132e7937fb6aa3db3'),
        ('site_private.business_site_complete(uuid)', 'ecv_s3_authz_reader', '5870afd7011b08d2cf83ca4c1ab1b2da5dcb5b52fecf81dccb216325576aa469'),
        ('site_private.request_uid()', 'ecv_s3_authz_reader', 'c047de1153332029c1159103240ad3faec15c725bc1f35d05b429d2a140e74b9')
       ) expected(signature,owner_name,body_sha256)
       WHERE NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(expected.signature)
          AND p.proowner=to_regrole(expected.owner_name) AND p.prosecdef
          AND p.proconfig=ARRAY['search_path=""']
          AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=expected.body_sha256))
 THEN RAISE EXCEPTION 'OWNER_ASSET_PREDECESSOR'; END IF;
END;
$predecessors$;

CREATE ROLE ecv_s49_content_reader NOLOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS;
GRANT ecv_s49_content_reader TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;
GRANT USAGE ON SCHEMA site_data,site_private,site_api TO ecv_s49_content_reader;

SET LOCAL ROLE ecv_s3_owner;
CREATE TABLE site_private.s49_content_runtime (
 singleton boolean PRIMARY KEY CHECK (singleton),
 enabled boolean NOT NULL DEFAULT false
);
INSERT INTO site_private.s49_content_runtime VALUES (true,false);
ALTER TABLE site_private.s49_content_runtime ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.s49_content_runtime FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE site_private.s49_content_runtime FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT ON site_private.s49_content_runtime TO ecv_s49_content_reader;
CREATE POLICY s49_content_runtime_read ON site_private.s49_content_runtime
  FOR SELECT TO ecv_s49_content_reader USING (true);
GRANT SELECT(id,owner_auth_user_id,status) ON site_data.sites TO ecv_s49_content_reader;
GRANT SELECT(site_id,asset_id,object_version,kind,byte_size,sha256)
  ON site_private.s49_files TO ecv_s49_content_reader;
GRANT SELECT(site_id,asset_id,object_version,native_version)
  ON site_private.s49_ready_files TO ecv_s49_content_reader;
CREATE POLICY s49_content_site_read ON site_data.sites FOR SELECT TO ecv_s49_content_reader
  USING (owner_auth_user_id=(SELECT site_private.request_uid()) AND status='active');
CREATE POLICY s49_content_file_read ON site_private.s49_files FOR SELECT TO ecv_s49_content_reader
  USING (site_private.business_site_complete(site_id));
CREATE POLICY s49_content_ready_read ON site_private.s49_ready_files FOR SELECT TO ecv_s49_content_reader
  USING (site_private.business_site_complete(site_id));
GRANT CREATE ON SCHEMA site_api TO ecv_s49_content_reader;
RESET ROLE;

GRANT EXECUTE ON FUNCTION site_private.request_uid(),site_private.business_site_complete(uuid)
  TO ecv_s49_content_reader;
GRANT EXECUTE ON FUNCTION site_private.lock_business_qualification() TO ecv_s49_content_reader;

SET LOCAL ROLE ecv_s49_content_reader;
CREATE FUNCTION site_api.owner_fixed_asset(asset_key uuid,expected_sha256 text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $owner_fixed_asset$
DECLARE who record; owner_site uuid; selected record;
BEGIN
 IF session_user<>'ecv_s3_internal_api_login' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
 THEN RAISE insufficient_privilege; END IF;
 IF asset_key IS NULL OR expected_sha256 IS NULL OR length(expected_sha256)<>64
      OR expected_sha256 !~ '^[0-9a-f]{64}$'
 THEN RAISE EXCEPTION 'INVALID_ASSET_REFERENCE' USING ERRCODE='22023'; END IF;

 -- Recheck the read switch after the existing session/epoch lock.
 SELECT * INTO STRICT who FROM site_private.lock_business_qualification();
 IF NOT EXISTS (SELECT FROM site_private.s49_content_runtime WHERE singleton AND enabled)
 THEN RAISE EXCEPTION 'OWNER_ASSET_CONTENT_DISABLED' USING ERRCODE='PT503'; END IF;
 SELECT s.id INTO owner_site
 FROM site_data.sites s WHERE s.owner_auth_user_id=who.uid AND s.status='active';
 IF owner_site IS NULL OR NOT site_private.business_site_complete(owner_site)
 THEN RAISE EXCEPTION 'ASSET_NOT_AVAILABLE' USING ERRCODE='PT404'; END IF;

 SELECT f.kind,f.byte_size,f.sha256,f.object_version,r.native_version INTO selected
 FROM site_private.s49_files f
 JOIN site_private.s49_ready_files r USING (site_id,asset_id,object_version)
 WHERE f.site_id=owner_site AND f.asset_id=asset_key AND f.sha256=expected_sha256;
 IF NOT FOUND THEN RAISE EXCEPTION 'ASSET_NOT_AVAILABLE' USING ERRCODE='PT404'; END IF;
 RETURN jsonb_build_object('version',1,'uid',who.uid,'sessionId',who.sid,'siteId',owner_site,
   'assetId',asset_key,'kind',selected.kind,'size',selected.byte_size,'sha256',selected.sha256,
   'objectVersion',selected.object_version,'nativeVersion',selected.native_version);
END;
$owner_fixed_asset$;
REVOKE ALL ON FUNCTION site_api.owner_fixed_asset(uuid,text) FROM PUBLIC,anon,authenticated,authenticator,service_role;
RESET ROLE;

REVOKE CREATE ON SCHEMA site_api FROM ecv_s49_content_reader;
DO $boundary$
DECLARE reader oid:='ecv_s49_content_reader'::regrole; routine oid:='site_api.owner_fixed_asset(uuid,text)'::regprocedure;
BEGIN
 IF EXISTS (SELECT FROM pg_proc p
   CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   WHERE p.oid=routine AND (p.proowner<>reader OR a.grantee<>reader))
 OR EXISTS (SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
   WHERE c.oid='site_private.s49_content_runtime'::regclass AND a.grantee<>c.relowner
     AND NOT (a.grantee=reader AND a.privilege_type='SELECT' AND NOT a.is_grantable))
 OR EXISTS (SELECT FROM pg_namespace n WHERE n.nspname IN ('site_data','site_private','site_api')
              AND has_schema_privilege(reader,n.oid,'CREATE'))
 OR EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname IN ('site_private','site_data','site_api') AND c.relkind IN ('r','p')
     AND (has_table_privilege(reader,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES,MAINTAIN')
       OR has_any_column_privilege(reader,c.oid,'INSERT,UPDATE,REFERENCES')))
 THEN RAISE EXCEPTION 'OWNER_ASSET_ACL_SCOPE'; END IF;
END;
$boundary$;

REVOKE ecv_s3_owner,ecv_s3_authz_reader,ecv_s3_grant_writer,ecv_s49_content_reader FROM postgres GRANTED BY postgres RESTRICT;
DO $cleanup$
DECLARE reader oid:='ecv_s49_content_reader'::regrole;
BEGIN
 IF (SELECT count(*) FROM pg_auth_members WHERE roleid=reader OR member=reader)<>1
    OR NOT EXISTS (SELECT FROM pg_auth_members WHERE roleid=reader AND member='postgres'::regrole
                     AND grantor=10 AND admin_option AND NOT inherit_option AND NOT set_option)
    OR EXISTS (SELECT FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.roleid
                WHERE r.rolname IN ('ecv_s3_owner','ecv_s3_authz_reader','ecv_s3_grant_writer','ecv_s49_content_reader')
                  AND m.member='postgres'::regrole AND m.grantor=m.member)
 THEN RAISE EXCEPTION 'OWNER_ASSET_ROLE_CLEANUP'; END IF;
END;
$cleanup$;
COMMIT;
