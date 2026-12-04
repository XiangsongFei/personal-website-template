-- Install the private PDF share recipient lookup with its login and gate closed.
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
 THEN RAISE EXCEPTION 'PDF_RECIPIENT_INSTALL_SCOPE'; END IF;
END;
$install$;
GRANT ecv_s3_owner TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
        AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR NOT EXISTS(SELECT FROM site_private.owner_pdf_share_runtime WHERE singleton AND NOT owner_enabled AND NOT reader_ready)
    OR (SELECT count(*) FROM pg_class WHERE oid IN (
        'site_private.owner_pdf_share_runtime'::regclass,'site_private.owner_pdf_shares'::regclass,
        'site_private.s49_files'::regclass,'site_private.s49_ready_files'::regclass,
        'site_data.sites'::regclass,'site_data.site_members'::regclass)
        AND relowner='ecv_s3_owner'::regrole AND relrowsecurity AND relforcerowsecurity)<>6
    OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid='site_api.owner_pdf_share(text,text,text)'::regprocedure
        AND p.proowner='ecv_owner_share_writer'::regrole AND p.prosecdef
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='6f78525afddad258de8085cb39bbc0cc06b7e8a0c388d788544fcbd1246ce815')
 THEN RAISE EXCEPTION 'PDF_RECIPIENT_PREDECESSOR'; END IF;
END;
$predecessors$;

CREATE ROLE ecv_owner_pdf_recipient_reader NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE ecv_owner_pdf_recipient_login NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT ecv_owner_pdf_recipient_reader TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;
ALTER ROLE ecv_owner_pdf_recipient_login SET default_transaction_read_only=on;
ALTER ROLE ecv_owner_pdf_recipient_login SET search_path=pg_catalog;

SET LOCAL ROLE ecv_s3_owner;
GRANT USAGE ON SCHEMA site_private,site_data,site_api TO ecv_owner_pdf_recipient_reader;
GRANT CREATE ON SCHEMA site_api TO ecv_owner_pdf_recipient_reader;
GRANT USAGE ON SCHEMA site_api TO ecv_owner_pdf_recipient_login;
GRANT SELECT(singleton,reader_ready) ON site_private.owner_pdf_share_runtime TO ecv_owner_pdf_recipient_reader;
GRANT SELECT(id,site_id,owner_uid,asset_id,object_version,native_version,file_sha256,token_digest,expires_at,revoked_at)
 ON site_private.owner_pdf_shares TO ecv_owner_pdf_recipient_reader;
GRANT SELECT(site_id,asset_id,object_version,kind,display_name,byte_size,sha256)
 ON site_private.s49_files TO ecv_owner_pdf_recipient_reader;
GRANT SELECT(site_id,asset_id,object_version,native_version) ON site_private.s49_ready_files TO ecv_owner_pdf_recipient_reader;
GRANT SELECT(id,status,owner_auth_user_id) ON site_data.sites TO ecv_owner_pdf_recipient_reader;
GRANT SELECT(site_id,auth_user_id,role,state) ON site_data.site_members TO ecv_owner_pdf_recipient_reader;
CREATE POLICY pdf_recipient_config ON site_private.owner_pdf_share_runtime FOR SELECT TO ecv_owner_pdf_recipient_reader
 USING(singleton);
CREATE POLICY pdf_recipient_share ON site_private.owner_pdf_shares FOR SELECT TO ecv_owner_pdf_recipient_reader
 USING(EXISTS(SELECT FROM site_private.owner_pdf_share_runtime WHERE singleton AND reader_ready));
CREATE POLICY pdf_recipient_source_file ON site_private.s49_files FOR SELECT TO ecv_owner_pdf_recipient_reader
 USING(kind IN ('pdf-zh','pdf-en'));
CREATE POLICY pdf_recipient_ready_version ON site_private.s49_ready_files FOR SELECT TO ecv_owner_pdf_recipient_reader
 USING(EXISTS(SELECT FROM site_private.owner_pdf_share_runtime WHERE singleton AND reader_ready));
CREATE POLICY pdf_recipient_active_site ON site_data.sites FOR SELECT TO ecv_owner_pdf_recipient_reader USING(status='active');
CREATE POLICY pdf_recipient_active_owner ON site_data.site_members FOR SELECT TO ecv_owner_pdf_recipient_reader
 USING(role='owner' AND state='active');
RESET ROLE;

SET LOCAL ROLE ecv_owner_pdf_recipient_reader;
CREATE FUNCTION site_api.read_owner_pdf_recipient(share_digest text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' SET TimeZone='UTC' AS $fn$
DECLARE selected record; file record;
BEGIN
 IF session_user<>'ecv_owner_pdf_recipient_login' OR current_setting('role')<>'none'
    OR current_setting('transaction_read_only')<>'on' THEN RAISE insufficient_privilege; END IF;
 IF share_digest IS NULL OR share_digest!~'^[0-9a-f]{64}$' THEN RETURN NULL; END IF;

 SELECT x.id,x.site_id,x.asset_id,x.object_version,x.native_version,x.file_sha256,x.expires_at,x.revoked_at INTO selected
 FROM site_private.owner_pdf_shares x
 JOIN site_data.sites s ON s.id=x.site_id AND s.owner_auth_user_id=x.owner_uid AND s.status='active'
 JOIN site_data.site_members o ON o.site_id=x.site_id AND o.auth_user_id=x.owner_uid AND o.role='owner' AND o.state='active'
 WHERE x.token_digest=share_digest;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF selected.revoked_at IS NOT NULL OR selected.expires_at<=statement_timestamp()
 THEN RETURN jsonb_build_object('state','ended'); END IF;

 SELECT f.kind,f.display_name,f.byte_size INTO file
 FROM site_private.s49_files f
 JOIN site_private.s49_ready_files r USING(site_id,asset_id,object_version)
 WHERE (f.site_id,f.asset_id,f.object_version,r.native_version,f.sha256)=
       (selected.site_id,selected.asset_id,selected.object_version,selected.native_version,selected.file_sha256)
       AND f.kind IN ('pdf-zh','pdf-en');
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('state','ready','shareId',selected.id,'siteId',selected.site_id,
   'assetId',selected.asset_id,'objectVersion',selected.object_version,'nativeVersion',selected.native_version,
   'name',file.display_name,'kind',file.kind,'size',file.byte_size,'sha256',selected.file_sha256,
   'expiresAt',to_char(selected.expires_at,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
END;
$fn$;
REVOKE ALL ON FUNCTION site_api.read_owner_pdf_recipient(text) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION site_api.read_owner_pdf_recipient(text) TO ecv_owner_pdf_recipient_login;
RESET ROLE;
SET LOCAL ROLE ecv_s3_owner;
REVOKE CREATE ON SCHEMA site_api FROM ecv_owner_pdf_recipient_reader;
RESET ROLE;

DO $closed$
DECLARE login_role oid:='ecv_owner_pdf_recipient_login'::regrole::oid;
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.owner_pdf_share_runtime WHERE singleton AND NOT owner_enabled AND NOT reader_ready)
    OR EXISTS(SELECT FROM pg_roles WHERE oid=login_role AND
        (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit))
    OR EXISTS(SELECT FROM pg_auth_members WHERE member=login_role OR roleid=login_role
        AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR has_schema_privilege(login_role,'site_private','USAGE')
    OR has_schema_privilege(login_role,'site_data','USAGE')
    OR has_schema_privilege(login_role,'site_api','CREATE')
    OR (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
          WHERE n.nspname='site_api' AND has_function_privilege(login_role,p.oid,'EXECUTE'))<>1
    OR NOT has_function_privilege(login_role,'site_api.read_owner_pdf_recipient(text)','EXECUTE')
 THEN RAISE EXCEPTION 'PDF_RECIPIENT_MUST_REMAIN_CLOSED'; END IF;
END;
$closed$;
REVOKE ecv_s3_owner,ecv_owner_pdf_recipient_reader FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
