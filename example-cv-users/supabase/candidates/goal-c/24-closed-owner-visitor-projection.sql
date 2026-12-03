-- J9 closed candidate for projection of a verified hostname's live full release.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

DO $install$
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
    OR current_setting('server_version_num')<>'170011'
    OR NOT EXISTS(SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='ecv_s3_owner' AND NOT
        (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit))
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid='ecv_s3_owner'::regrole)<>1
    OR NOT EXISTS(SELECT FROM pg_auth_members WHERE roleid='ecv_s3_owner'::regrole
       AND member='postgres'::regrole AND grantor=10 AND admin_option AND NOT inherit_option AND NOT set_option)
    OR pg_has_role(current_user,'ecv_s3_owner','USAGE') OR pg_has_role(current_user,'ecv_s3_owner','SET')
 THEN RAISE EXCEPTION 'OWNER_PROJECTION_INSTALL_SCOPE'; END IF;
END;
$install$;

GRANT ecv_s3_owner TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
     AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime
     WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
    OR (SELECT count(*) FROM pg_class WHERE oid IN
        (to_regclass('site_private.owner_release_runtime'),to_regclass('site_private.owner_release_addresses'),
         to_regclass('site_private.owner_release_material'),to_regclass('site_data.site_domains'),
         to_regclass('site_data.site_members'),to_regclass('site_data.sites'),to_regclass('site_data.site_publications'))
        AND relowner='ecv_s3_owner'::regrole AND relrowsecurity AND relforcerowsecurity)<>7
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('site_api.owner_site_release(uuid,text,jsonb)')
        AND proowner='ecv_s3_command_writer'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
        AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='dfeb90e8fe8951dbec349ab051f963ea823d1ccd7358ee574a8c35a190186508')
 THEN RAISE EXCEPTION 'OWNER_PROJECTION_PREDECESSOR'; END IF;
END;
$predecessors$;

CREATE ROLE ecv_owner_projection_reader NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT ecv_owner_projection_reader TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

SET LOCAL ROLE ecv_s3_owner;
ALTER TABLE site_private.owner_release_runtime ADD COLUMN read_enabled boolean NOT NULL DEFAULT false;

GRANT USAGE ON SCHEMA site_private,site_data,site_api TO ecv_owner_projection_reader;
GRANT CREATE ON SCHEMA site_api TO ecv_owner_projection_reader;
GRANT SELECT(singleton,read_enabled,media_enabled) ON site_private.owner_release_runtime TO ecv_owner_projection_reader;
GRANT SELECT(site_id,domain_id,hostname,enabled,verified_at) ON site_private.owner_release_addresses TO ecv_owner_projection_reader;
GRANT SELECT(site_id,snapshot_id,snapshot,media_references) ON site_private.owner_release_material TO ecv_owner_projection_reader;
GRANT SELECT(id,site_id,slug,is_primary) ON site_data.site_domains TO ecv_owner_projection_reader;
GRANT SELECT(id,owner_auth_user_id,status) ON site_data.sites TO ecv_owner_projection_reader;
GRANT SELECT(site_id,auth_user_id,role,state) ON site_data.site_members TO ecv_owner_projection_reader;
GRANT SELECT(site_id,state,snapshot_id,publication_revision) ON site_data.site_publications TO ecv_owner_projection_reader;

CREATE POLICY owner_projection_config ON site_private.owner_release_runtime FOR SELECT TO ecv_owner_projection_reader USING(singleton);
CREATE POLICY owner_projection_address ON site_private.owner_release_addresses FOR SELECT TO ecv_owner_projection_reader
 USING(enabled AND verified_at<=statement_timestamp() AND EXISTS(SELECT FROM site_private.owner_release_runtime WHERE singleton AND read_enabled));
CREATE POLICY owner_projection_domain ON site_data.site_domains FOR SELECT TO ecv_owner_projection_reader
 USING(is_primary AND EXISTS(SELECT FROM site_private.owner_release_addresses a WHERE (a.site_id,a.domain_id)=(site_domains.site_id,site_domains.id)));
CREATE POLICY owner_projection_site ON site_data.sites FOR SELECT TO ecv_owner_projection_reader
 USING(status='active' AND EXISTS(SELECT FROM site_private.owner_release_addresses a WHERE a.site_id=sites.id));
CREATE POLICY owner_projection_member ON site_data.site_members FOR SELECT TO ecv_owner_projection_reader
 USING(role='owner' AND state='active' AND EXISTS(SELECT FROM site_private.owner_release_addresses a WHERE a.site_id=site_members.site_id));
CREATE POLICY owner_projection_pointer ON site_data.site_publications FOR SELECT TO ecv_owner_projection_reader
 USING(state='published' AND EXISTS(SELECT FROM site_private.owner_release_addresses a WHERE a.site_id=site_publications.site_id));
CREATE POLICY owner_projection_material ON site_private.owner_release_material FOR SELECT TO ecv_owner_projection_reader
 USING(EXISTS(SELECT FROM site_data.site_publications p WHERE (p.site_id,p.snapshot_id)=(owner_release_material.site_id,owner_release_material.snapshot_id)));
RESET ROLE;

SET LOCAL ROLE ecv_owner_projection_reader;
CREATE FUNCTION site_api.read_owner_public_release(hostname text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
 release record;
 projection jsonb;
 references_data jsonb;
 hidden_sections jsonb;
 section_name text;
BEGIN
 IF hostname IS NULL OR hostname !~ '^[a-z][a-z0-9-]{1,46}[a-z0-9]\.sites\.example-cv\.com$'
 THEN RAISE EXCEPTION 'PUBLIC_NOT_FOUND' USING ERRCODE='PT404'; END IF;

 SELECT a.hostname,s.id AS site_id,p.snapshot_id,p.publication_revision,m.snapshot,m.media_references,r.media_enabled
 INTO release
 FROM site_private.owner_release_addresses a
 JOIN site_private.owner_release_runtime r ON r.singleton AND r.read_enabled
 JOIN site_data.site_domains d ON (d.site_id,d.id)=(a.site_id,a.domain_id) AND d.is_primary
 JOIN site_data.sites s ON s.id=a.site_id AND s.status='active'
 JOIN site_data.site_members u ON u.site_id=s.id AND u.auth_user_id=s.owner_auth_user_id AND u.role='owner' AND u.state='active'
 JOIN site_data.site_publications p ON p.site_id=s.id AND p.state='published'
 JOIN site_private.owner_release_material m ON (m.site_id,m.snapshot_id)=(p.site_id,p.snapshot_id)
 WHERE a.hostname=read_owner_public_release.hostname AND a.hostname=d.slug||'.sites.example-cv.com'
       AND a.enabled AND a.verified_at<=statement_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'PUBLIC_NOT_FOUND' USING ERRCODE='PT404'; END IF;

 projection:=release.snapshot;
 references_data:=release.media_references;
 hidden_sections:=projection#>'{material,appearance,hidden}';
 -- Preserve the existing public wire shape while excluding hidden sections
 -- before the response leaves the database.
 FOR section_name IN SELECT key FROM jsonb_object_keys(projection#>'{material,sections}') AS sections(key)
    WHERE hidden_sections ? key
 LOOP
   projection:=jsonb_set(projection,ARRAY['material','sections',section_name],'null'::jsonb);
   projection:=jsonb_set(projection,ARRAY['basis','sections',section_name],'0'::jsonb);
 END LOOP;
 IF hidden_sections ? 'introduction' THEN
   projection:=jsonb_set(projection,'{material,introduction,entries}','[]'::jsonb);
   projection:=jsonb_set(projection,'{basis,introduction}','0'::jsonb);
 END IF;
 IF NOT release.media_enabled THEN
   projection:=jsonb_set(projection,'{material,files}','[]'::jsonb);
   references_data:='[]'::jsonb;
 END IF;
 RETURN jsonb_build_object('origin','https://'||release.hostname,'siteId',release.site_id,
   'snapshotId',release.snapshot_id,'publicationRevision',release.publication_revision,
   'snapshot',projection,'references',references_data);
END;
$fn$;
REVOKE ALL ON FUNCTION site_api.read_owner_public_release(text) FROM PUBLIC,anon,authenticated,authenticator,service_role;

DO $closed$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.owner_release_runtime WHERE singleton AND NOT read_enabled AND NOT media_enabled)
    OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
       WHERE p.oid='site_api.read_owner_public_release(text)'::regprocedure AND a.grantee<>p.proowner)
 THEN RAISE EXCEPTION 'OWNER_PROJECTION_MUST_REMAIN_CLOSED'; END IF;
END;
$closed$;
RESET ROLE;

SET LOCAL ROLE ecv_s3_owner;
REVOKE CREATE ON SCHEMA site_api FROM ecv_owner_projection_reader;
RESET ROLE;
REVOKE ecv_owner_projection_reader,ecv_s3_owner FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
