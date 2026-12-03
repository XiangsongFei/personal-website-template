-- J9 candidate for a read-only Owner file catalog over ready, fixed versions.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

DO $deployment_scope$
DECLARE prior_roles oid[]:=ARRAY[
  'ecv_s3_owner'::regrole::oid,'ecv_s3_authz_reader'::regrole::oid,'ecv_s3_grant_writer'::regrole::oid,
  'ecv_s49_content_reader'::regrole::oid];
BEGIN
 IF current_database()<>'postgres' OR current_user<>'postgres' OR session_user<>current_user
    OR current_setting('server_version_num')<>'170011'
    OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    OR NOT EXISTS (SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper)
    OR (SELECT count(*) FROM pg_roles WHERE oid=ANY(prior_roles)
        AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit))<>4
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=ANY(prior_roles))<>4
    OR EXISTS (SELECT FROM pg_auth_members WHERE roleid=ANY(prior_roles)
        AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR EXISTS (SELECT FROM unnest(prior_roles) r(oid)
        WHERE pg_has_role(current_user,r.oid,'USAGE') OR pg_has_role(current_user,r.oid,'SET'))
 THEN RAISE EXCEPTION 'OWNER_CATALOG_DEPLOYMENT_SCOPE'; END IF;
END;
$deployment_scope$;

GRANT ecv_s3_owner,ecv_s3_authz_reader,ecv_s3_grant_writer,ecv_s49_content_reader TO postgres
  WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS (SELECT FROM site_private.business_runtime WHERE singleton
        AND NOT enabled AND NOT proof_verifier_ready
        AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='site_private' AND c.relname IN ('s49_content_runtime','s49_files','s49_ready_files',
          's49_file_revisions','resume_text_revisions','j5_site_versions')
          AND c.relowner='ecv_s3_owner'::regrole AND c.relrowsecurity AND c.relforcerowsecurity)<>6
    OR NOT EXISTS(SELECT FROM site_private.s49_content_runtime WHERE singleton AND NOT enabled)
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
 THEN RAISE EXCEPTION 'OWNER_CATALOG_PREDECESSOR'; END IF;
END;
$predecessors$;

SET LOCAL ROLE ecv_s3_owner;
GRANT SELECT(display_name) ON site_private.s49_files TO ecv_s49_content_reader;
GRANT SELECT(site_id,revision,slot,asset_id) ON site_private.s49_file_revisions TO ecv_s49_content_reader;
GRANT SELECT(site_id,section,revision,content) ON site_private.resume_text_revisions TO ecv_s49_content_reader;
CREATE POLICY owner_catalog_reference_read ON site_private.s49_file_revisions FOR SELECT TO ecv_s49_content_reader
 USING(site_private.business_site_complete(site_id));
CREATE POLICY owner_catalog_projects_read ON site_private.resume_text_revisions FOR SELECT TO ecv_s49_content_reader
 USING(section='projects' AND site_private.business_site_complete(site_id));
GRANT CREATE ON SCHEMA site_api TO ecv_s49_content_reader;
RESET ROLE;

SET LOCAL ROLE ecv_s49_content_reader;
CREATE FUNCTION site_api.owner_file_catalog() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $catalog$
DECLARE actor record; owner_site uuid; reply jsonb;
BEGIN
 IF session_user<>'ecv_s3_internal_api_login' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
 THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO STRICT actor FROM site_private.lock_business_qualification();
 IF NOT EXISTS(SELECT FROM site_private.s49_content_runtime WHERE singleton AND enabled)
 THEN RAISE EXCEPTION 'OWNER_FILE_CATALOG_DISABLED' USING ERRCODE='PT503'; END IF;
 SELECT s.id INTO owner_site FROM site_data.sites s WHERE s.owner_auth_user_id=actor.uid AND s.status='active';
 IF owner_site IS NULL OR NOT site_private.business_site_complete(owner_site)
 THEN RAISE insufficient_privilege; END IF;

 -- Every projected file and reference comes from the same statement snapshot.
 WITH current_projects AS (
   SELECT content FROM site_private.resume_text_revisions WHERE site_id=owner_site AND section='projects'
   ORDER BY revision DESC LIMIT 1
 ), projects AS (
   SELECT coalesce(array_agg((item->>'id')::uuid ORDER BY item->>'id'),'{}'::uuid[]) AS identifiers
   FROM current_projects CROSS JOIN LATERAL jsonb_array_elements(content->'entries') item
 ), ready AS (
   SELECT f.asset_id,f.display_name,f.kind,f.byte_size,f.sha256
   FROM site_private.s49_files f JOIN site_private.s49_ready_files r USING(site_id,asset_id,object_version)
   WHERE f.site_id=owner_site ORDER BY f.asset_id LIMIT 65
 ), reference_head AS (
   SELECT DISTINCT ON(r.slot) r.slot,r.asset_id
   FROM site_private.s49_file_revisions r WHERE r.site_id=owner_site ORDER BY r.slot,r.revision DESC
 ), visible_references AS (
   SELECT r.slot,r.asset_id,
     CASE WHEN r.slot LIKE 'project:%' THEN 'image' ELSE r.slot END AS expected_kind
   FROM reference_head r CROSS JOIN projects p
   WHERE r.asset_id IS NOT NULL AND CASE WHEN r.slot LIKE 'project:%'
     THEN substring(r.slot,9)::uuid=ANY(p.identifiers) ELSE true END
 ), reference_revision AS (
   SELECT coalesce(max(revision),0) AS head FROM site_private.s49_file_revisions WHERE site_id=owner_site
 )
 SELECT jsonb_build_object('siteId',owner_site,'projectIds',identifiers,'revision',head,
   'capabilities',jsonb_build_object('png',false,'pdf',false,'reference',false),
   'files',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',asset_id,'name',display_name,'state','ready',
              'kind',kind,'size',byte_size,'sha256',sha256) ORDER BY asset_id),'[]'::jsonb) FROM ready),
   'references',(SELECT coalesce(jsonb_object_agg(r.slot,r.asset_id),'{}'::jsonb) FROM visible_references r))
 INTO reply FROM projects CROSS JOIN reference_revision
 WHERE cardinality(identifiers)<=128 AND (SELECT count(*) FROM ready)<=64
   AND (SELECT count(*) FROM visible_references)<=128
   AND NOT EXISTS(SELECT FROM visible_references r LEFT JOIN ready f USING(asset_id)
                  WHERE f.kind IS DISTINCT FROM r.expected_kind);
 IF reply IS NULL THEN RAISE EXCEPTION 'OWNER_FILE_CATALOG_BOUNDS' USING ERRCODE='PT503'; END IF;
 RETURN reply;
END;
$catalog$;
REVOKE ALL ON FUNCTION site_api.owner_file_catalog() FROM PUBLIC,anon,authenticated,authenticator,service_role;
RESET ROLE;

REVOKE CREATE ON SCHEMA site_api FROM ecv_s49_content_reader;
DO $permissions$
DECLARE reader oid:='ecv_s49_content_reader'::regrole;
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   WHERE p.oid='site_api.owner_file_catalog()'::regprocedure AND (p.proowner<>reader OR a.grantee<>reader))
 OR EXISTS(SELECT FROM pg_namespace n WHERE n.nspname IN ('site_private','site_data','site_api')
             AND has_schema_privilege(reader,n.oid,'CREATE'))
 OR EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname IN ('site_private','site_data','site_api') AND c.relkind IN ('r','p')
     AND (has_table_privilege(reader,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES,MAINTAIN')
       OR has_any_column_privilege(reader,c.oid,'INSERT,UPDATE,REFERENCES')))
 THEN RAISE EXCEPTION 'OWNER_CATALOG_ACL_SCOPE'; END IF;
END;
$permissions$;

REVOKE ecv_s3_owner,ecv_s3_authz_reader,ecv_s3_grant_writer,ecv_s49_content_reader FROM postgres GRANTED BY postgres RESTRICT;
DO $cleanup$
BEGIN
 IF EXISTS(SELECT FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.roleid
   WHERE r.rolname IN ('ecv_s3_owner','ecv_s3_authz_reader','ecv_s3_grant_writer','ecv_s49_content_reader')
     AND m.member='postgres'::regrole AND m.grantor=m.member)
 THEN RAISE EXCEPTION 'OWNER_CATALOG_ROLE_CLEANUP'; END IF;
END;
$cleanup$;
COMMIT;
