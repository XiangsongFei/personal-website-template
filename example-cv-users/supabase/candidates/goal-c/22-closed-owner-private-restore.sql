-- J9 candidate for ordinary Owner restore into the private draft.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

DO $install$
DECLARE roles oid[]:=ARRAY['ecv_s3_owner'::regrole::oid,'ecv_s3_authz_reader'::regrole::oid,
                           'ecv_s3_grant_writer'::regrole::oid,'ecv_s3_command_writer'::regrole::oid,'ecv_owner_reference_writer'::regrole::oid];
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
    OR current_setting('server_version_num')<>'170011'
    OR NOT EXISTS(SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    OR (SELECT count(*) FROM pg_roles WHERE oid=ANY(roles) AND NOT
       (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit OR rolbypassrls))<>5
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=ANY(roles))<>5
    OR EXISTS(SELECT FROM pg_auth_members WHERE roleid=ANY(roles)
         AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR EXISTS(SELECT FROM unnest(roles) r(oid)
         WHERE pg_has_role(current_user,r.oid,'USAGE') OR pg_has_role(current_user,r.oid,'SET'))
 THEN RAISE EXCEPTION 'PRIVATE_RESTORE_INSTALL_SCOPE'; END IF;
END;
$install$;

GRANT ecv_s3_owner,ecv_s3_authz_reader,ecv_s3_grant_writer,ecv_s3_command_writer,ecv_owner_reference_writer TO postgres
 WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
    AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
 OR NOT EXISTS(SELECT FROM site_private.resume_text_runtime WHERE singleton AND NOT enabled)
 OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime
     WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
 OR (SELECT count(*) FROM pg_class WHERE oid IN
     (to_regclass('site_private.j5_site_versions'),to_regclass('site_private.owner_reference_runtime'),
      to_regclass('site_private.s49_ready_files'),to_regclass('site_private.s49_file_revisions'))
   AND relowner='ecv_s3_owner'::regrole AND relrowsecurity AND relforcerowsecurity)<>4
 OR EXISTS(SELECT FROM (VALUES
   ('site_api.owner_file_reference(text,jsonb)','ecv_owner_reference_writer',true,'ef0f7949fcf87b88dea6d1f9162e9d41fd5ef6a286c699fe3f485beba2d8a9d5'),
   ('site_private.j5_locked_version_material(uuid)','ecv_s3_command_writer',false,'d5dc27b68d2549ea477f3c5bee150ee6bd6f4d281cfc735cc3d53aace012e454'),
   ('site_api.save_text_draft(uuid,jsonb,text)','ecv_s3_command_writer',true,'6e624611dab7ba7ab25067b3adc63f457fbba0b21bd27446dbf20b972dd67ab0'),
   ('site_api.save_resume_text(jsonb,text)','ecv_s3_command_writer',true,'9f22cc7623f62b192973a348931e456574c7b56eeb1e77bb87d8cb9663804bbc')
 ) expected(signature,owner_name,definer,hash)
 WHERE NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(expected.signature)
  AND p.proowner=to_regrole(expected.owner_name) AND p.prosecdef=expected.definer AND p.proconfig=ARRAY['search_path=""']
  AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=expected.hash))
 THEN RAISE EXCEPTION 'PRIVATE_RESTORE_PREDECESSOR'; END IF;
END;
$predecessors$;

SET LOCAL ROLE ecv_owner_reference_writer;
GRANT EXECUTE ON FUNCTION site_api.owner_file_reference(text,jsonb) TO ecv_s3_command_writer;
RESET ROLE;

SET LOCAL ROLE ecv_s3_owner;
CREATE TABLE site_private.j5_restore_runtime (
  singleton boolean PRIMARY KEY CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false
);
INSERT INTO site_private.j5_restore_runtime(singleton) VALUES(true);
CREATE TABLE site_private.j5_restore_receipts (
  site_id uuid NOT NULL,
  request_id uuid NOT NULL,
  source_version_id uuid NOT NULL,
  actor_uid uuid NOT NULL,
  actor_sid uuid NOT NULL,
  request_sha text NOT NULL CHECK(request_sha ~ '^[0-9a-f]{64}$'),
  basis_before jsonb NOT NULL,
  basis_after jsonb NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(site_id,request_id),
  FOREIGN KEY(site_id,actor_uid) REFERENCES site_data.sites(id,owner_auth_user_id) ON DELETE RESTRICT,
  FOREIGN KEY(site_id,source_version_id) REFERENCES site_private.j5_site_versions(site_id,version_id) ON DELETE RESTRICT
);
ALTER TABLE site_private.j5_restore_runtime OWNER TO ecv_s3_owner;
ALTER TABLE site_private.j5_restore_receipts OWNER TO ecv_s3_owner;
ALTER TABLE site_private.j5_restore_runtime ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.j5_restore_runtime FORCE ROW LEVEL SECURITY;
ALTER TABLE site_private.j5_restore_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.j5_restore_receipts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.j5_restore_runtime,site_private.j5_restore_receipts FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT,UPDATE(enabled) ON site_private.j5_restore_runtime TO ecv_s3_command_writer;
GRANT SELECT,INSERT ON site_private.j5_restore_receipts TO ecv_s3_command_writer;
CREATE POLICY j5_restore_config ON site_private.j5_restore_runtime FOR SELECT TO ecv_s3_command_writer USING(singleton);
CREATE POLICY j5_restore_config_lock ON site_private.j5_restore_runtime FOR UPDATE TO ecv_s3_command_writer
  USING(singleton) WITH CHECK(false);
CREATE POLICY j5_restore_receipt_read ON site_private.j5_restore_receipts FOR SELECT TO ecv_s3_command_writer
  USING(site_private.business_site_complete(site_id) AND site_private.business_qualified());
CREATE POLICY j5_restore_receipt_new ON site_private.j5_restore_receipts FOR INSERT TO ecv_s3_command_writer
  WITH CHECK(actor_uid=site_private.request_uid() AND site_private.business_site_complete(site_id) AND site_private.business_qualified());
GRANT CREATE ON SCHEMA site_private,site_api TO ecv_s3_command_writer;
RESET ROLE;

SET LOCAL ROLE ecv_s3_command_writer;
CREATE FUNCTION site_private.j5_restore_authorize(target uuid,require_enabled boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $fn$
BEGIN
  PERFORM 1 FROM site_private.j5_restore_runtime WHERE singleton AND (enabled OR NOT require_enabled) FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'J5_RESTORE_CLOSED' USING ERRCODE='PT503'; END IF;
  IF NOT site_private.business_site_complete(target)
  THEN RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501'; END IF;
END;
$fn$;

CREATE FUNCTION site_private.j5_empty_restore_section(section_key text) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $fn$
  SELECT CASE section_key
    WHEN 'profile' THEN '{"shared":{"graduationValue":"","avatarInitials":"","footerName":"","copyright":""},
      "translations":{"zh":{"name":"","navAboutLabel":"","graduationLabel":"","emailActionLabel":"","avatarLabel":"",
        "contactFocusHeading":"","contactStatusHeading":""},"en":{"name":"","navAboutLabel":"","graduationLabel":"",
        "emailActionLabel":"","avatarLabel":"","contactFocusHeading":"","contactStatusHeading":""}}}'::jsonb
    WHEN 'contact' THEN '{"translations":{},"focus":[],"status":[]}'::jsonb
    WHEN 'links' THEN '{"shared":{"emailLabel":"","githubLabel":"","linkedInDisplayName":"","linkedInLabel":"","email":"","github":""},
      "translations":{}}'::jsonb
    WHEN 'site-text' THEN '{"navigation":{},"translations":{}}'::jsonb
    WHEN 'education' THEN '{"entries":[]}'::jsonb
    WHEN 'experience' THEN '{"entries":[]}'::jsonb
    WHEN 'projects' THEN '{"entries":[]}'::jsonb
    WHEN 'skills' THEN '{"entries":[]}'::jsonb
    WHEN 'awards' THEN '{"entries":[]}'::jsonb
  END;
$fn$;

-- Preserve the original compact command limit when restoring a section read
-- back as JSONB. Spaces inside text values are encoded without modification.
CREATE FUNCTION site_private.j5_compact_wire(value jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $fn$
BEGIN
  CASE jsonb_typeof(value)
  WHEN 'object' THEN
    RETURN '{'||coalesce((SELECT string_agg(to_jsonb(key)::text||':'||site_private.j5_compact_wire(item),',' ORDER BY key)
      FROM jsonb_each(value) AS fields(key,item)),'')||'}';
  WHEN 'array' THEN
    RETURN '['||coalesce((SELECT string_agg(site_private.j5_compact_wire(item),',' ORDER BY n)
      FROM jsonb_array_elements(value) WITH ORDINALITY AS entries(item,n)),'')||']';
  ELSE RETURN value::text;
  END CASE;
END;
$fn$;

CREATE FUNCTION site_private.j5_restore_references(target uuid, wanted jsonb, revision bigint,
  remove_first boolean) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $fn$
DECLARE next_revision bigint:=revision; assignment record; response jsonb;
BEGIN
  -- Clear current project references before their project is removed. After
  -- restoring project text, bring visible slots to the exact requested assets.
  FOR assignment IN
    WITH desired AS (
      SELECT item->>'slot' AS slot,(item->>'assetId')::uuid AS asset
      FROM jsonb_array_elements(wanted) item
    ), latest AS (
      SELECT DISTINCT ON (f.slot) f.slot,f.asset_id AS asset
      FROM site_private.s49_file_revisions f WHERE f.site_id=target ORDER BY f.slot,f.revision DESC
    ), projects AS (
      SELECT t.content FROM site_private.resume_text_revisions t
      WHERE (t.site_id,t.section)=(target,'projects') ORDER BY t.revision DESC LIMIT 1
    )
    SELECT coalesce(c.slot,d.slot) AS slot,d.asset
    FROM latest c FULL JOIN desired d USING(slot)
    WHERE c.asset IS DISTINCT FROM d.asset
      AND (NOT remove_first OR (c.slot LIKE 'project:%' AND d.asset IS NULL))
      AND (coalesce(c.slot,d.slot) NOT LIKE 'project:%'
        OR EXISTS (SELECT FROM projects CROSS JOIN LATERAL jsonb_array_elements(projects.content->'entries') p(value)
          WHERE p.value->>'id'=substring(coalesce(c.slot,d.slot) from 9)))
    ORDER BY 1
  LOOP
    response:=site_api.owner_file_reference('reference',jsonb_build_object('requestId',gen_random_uuid(),
       'slot',assignment.slot,'assetId',assignment.asset,'expectedRevision',next_revision));
    IF response->>'state' IS DISTINCT FROM 'ready' OR response->'revision' IS DISTINCT FROM to_jsonb(next_revision+1)
    THEN RAISE EXCEPTION 'J5_RESTORE_REFERENCE_UNAVAILABLE' USING ERRCODE='PT503'; END IF;
    next_revision:=next_revision+1;
  END LOOP;
  RETURN next_revision;
END;
$fn$;

CREATE FUNCTION site_api.j5_owner_private_restore(target uuid, action text, command jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  who record;
  restore_key uuid;
  source_key uuid;
  source_version site_private.j5_site_versions%ROWTYPE;
  prior site_private.j5_restore_receipts%ROWTYPE;
  expected jsonb;
  current_version jsonb;
  previous_files bigint;
  request_hash text;
  section_key text;
  section_command jsonb;
  result jsonb;
  project_rev bigint;
  publication_before jsonb;
  publication_after jsonb;
BEGIN
  SELECT * INTO STRICT who FROM site_private.resume_text_authorize(target,'projects') AS q(uid uuid,sid uuid);
  PERFORM site_private.j5_restore_authorize(target,false);
  IF action IS NULL OR action NOT IN ('restore','receipt') OR jsonb_typeof(command) IS DISTINCT FROM 'object'
    OR octet_length(command::text)>4096 OR NOT command ?& ARRAY['requestId','sourceVersionId','expected']
    OR command-ARRAY['requestId','sourceVersionId','expected']<>'{}'::jsonb
    OR (command->>'requestId') IS NULL OR (command->>'sourceVersionId') IS NULL
    OR (command->>'requestId') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    OR (command->>'sourceVersionId') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    OR jsonb_typeof(command->'expected') IS DISTINCT FROM 'object'
  THEN RAISE EXCEPTION 'J5_RESTORE_INVALID' USING ERRCODE='22023'; END IF;
  restore_key:=(command->>'requestId')::uuid;
  source_key:=(command->>'sourceVersionId')::uuid;
  expected:=command->'expected';
  request_hash:=encode(extensions.digest(convert_to(command::text,'UTF8'),'sha256'),'hex');
  IF action='restore' THEN
    PERFORM 1 FROM site_data.sites WHERE id=target FOR UPDATE;
    PERFORM pg_advisory_xact_lock(hashtextextended('s49.reference:'||target::text,0));
  END IF;
  PERFORM site_private.j5_restore_authorize(target,false);
  SELECT * INTO prior FROM site_private.j5_restore_receipts r
    WHERE (r.site_id,r.request_id)=(target,restore_key);
  IF FOUND THEN
    IF (prior.actor_uid,prior.actor_sid) IS DISTINCT FROM (who.uid,who.sid)
    THEN RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501'; END IF;
    IF prior.request_sha<>request_hash THEN RAISE EXCEPTION 'REQUEST_CONFLICT' USING ERRCODE='PT409'; END IF;
  ELSIF action='restore' THEN
    PERFORM site_private.j5_restore_authorize(target,true);
    SELECT * INTO source_version FROM site_private.j5_site_versions v
      WHERE (v.site_id,v.version_id)=(target,source_key);
    IF NOT FOUND THEN RAISE EXCEPTION 'J5_VERSION_MISSING' USING ERRCODE='PT404'; END IF;
    SELECT jsonb_build_array(p.state,p.snapshot_id,p.publication_revision) INTO STRICT publication_before
      FROM site_data.site_publications p WHERE p.site_id=target;
    current_version:=site_private.j5_locked_version_material(target);
    IF current_version IS NULL THEN RAISE EXCEPTION 'J5_DRAFT_UNAVAILABLE' USING ERRCODE='PT503'; END IF;
    IF current_version->'basis' IS DISTINCT FROM expected THEN RAISE EXCEPTION 'REVISION_CONFLICT' USING ERRCODE='PT409'; END IF;
    IF EXISTS (
      SELECT FROM jsonb_array_elements(source_version.material->'files') pinned(value)
      WHERE NOT EXISTS (
        SELECT FROM site_private.s49_ready_files ready
        JOIN site_private.s49_files file ON (file.site_id,file.asset_id,file.object_version)=(ready.site_id,ready.asset_id,ready.object_version)
        WHERE ready.site_id=target AND ready.asset_id=(pinned.value->>'assetId')::uuid
          AND ready.native_version=(pinned.value->>'nativeVersion')::uuid AND ready.object_version=(pinned.value->>'objectVersion')::uuid
          AND file.kind=pinned.value->>'kind' AND file.sha256=pinned.value->>'sha256'
          AND file.byte_size=(pinned.value->>'size')::integer))
    THEN RAISE EXCEPTION 'J5_FILE_VERSION_UNAVAILABLE' USING ERRCODE='PT409'; END IF;

    previous_files:=site_private.j5_restore_references(target,source_version.material->'files',
      (expected->>'files')::bigint,true);
    section_command:=jsonb_build_object('schema_version',1,'request_id',gen_random_uuid(),
      'expected_draft_revision',expected->'introduction','payload',source_version.material->'introduction');
    PERFORM site_api.save_text_draft(target,section_command,site_private.s36_request_text('save_text_draft',section_command));
    FOREACH section_key IN ARRAY ARRAY['profile','contact','links','site-text','education','experience','projects','skills','awards'] LOOP
      section_command:=jsonb_build_object('siteId',target,'requestId',gen_random_uuid(),'section',section_key,
        'expectedRevision',expected->'sections'->section_key,'content',
        coalesce(nullif(source_version.material->'sections'->section_key,'null'::jsonb),site_private.j5_empty_restore_section(section_key)));
      result:=site_api.save_resume_text(section_command,site_private.j5_compact_wire(section_command));
      IF section_key='projects' THEN project_rev:=(result->'snapshot'->>'revision')::bigint; END IF;
    END LOOP;

    PERFORM site_api.j5_owner_appearance(target,'save',jsonb_build_object('requestId',gen_random_uuid(),
      'expectedRevision',expected->'appearance','appearance',
      coalesce(nullif(source_version.material->'appearance','null'::jsonb),'{"palette":"default","font":"default",
        "layout":"default","hidden":[],"customColors":{"background":"#ffffff","accent":"#315844"},
        "customFonts":{"zh":"system","en":"system","heading":"sans"}}'::jsonb)));
    PERFORM site_api.j5_owner_method_pairs(target,'save',jsonb_build_object('requestId',gen_random_uuid(),
      'expectedRevision',expected->'methodPairs','projectRevision',project_rev,'pairs',source_version.material->'methodPairs'));
    previous_files:=site_private.j5_restore_references(target,source_version.material->'files',previous_files,false);

    current_version:=site_private.j5_locked_version_material(target);
    IF current_version IS NULL OR current_version->'material'->'files' IS DISTINCT FROM source_version.material->'files'
      OR current_version->'basis'->'files' IS DISTINCT FROM to_jsonb(previous_files)
    THEN RAISE EXCEPTION 'J5_RESTORE_RESULT_UNAVAILABLE' USING ERRCODE='PT503'; END IF;
    SELECT jsonb_build_array(p.state,p.snapshot_id,p.publication_revision) INTO STRICT publication_after
      FROM site_data.site_publications p WHERE p.site_id=target;
    IF publication_after IS DISTINCT FROM publication_before
    THEN RAISE EXCEPTION 'J5_RESTORE_PUBLICATION_CHANGED' USING ERRCODE='PT409'; END IF;
    INSERT INTO site_private.j5_restore_receipts (site_id,request_id,source_version_id,actor_uid,actor_sid,request_sha,basis_before,basis_after)
      VALUES(target,restore_key,source_key,who.uid,who.sid,request_hash,expected,current_version->'basis') RETURNING * INTO prior;
  END IF;
  PERFORM site_private.j5_restore_authorize(target,false);
  PERFORM site_private.resume_text_authorize(target,'projects');
  PERFORM site_private.s36_assert_authority(target,who.uid,who.sid);
  IF prior.request_id IS NULL THEN RETURN jsonb_build_object('state','unknown'); END IF;
  RETURN jsonb_build_object('state','confirmed','siteId',target,'requestId',prior.request_id,'sourceVersionId',prior.source_version_id,
    'destination','private-draft','basis',prior.basis_after);
END;
$fn$;

ALTER FUNCTION site_private.j5_restore_authorize(uuid,boolean) OWNER TO ecv_s3_command_writer;
ALTER FUNCTION site_private.j5_empty_restore_section(text) OWNER TO ecv_s3_command_writer;
ALTER FUNCTION site_private.j5_compact_wire(jsonb) OWNER TO ecv_s3_command_writer;
ALTER FUNCTION site_private.j5_restore_references(uuid,jsonb,bigint,boolean) OWNER TO ecv_s3_command_writer;
ALTER FUNCTION site_api.j5_owner_private_restore(uuid,text,jsonb) OWNER TO ecv_s3_command_writer;
REVOKE ALL ON FUNCTION site_private.j5_restore_authorize(uuid,boolean),site_private.j5_empty_restore_section(text),
  site_private.j5_compact_wire(jsonb),site_private.j5_restore_references(uuid,jsonb,bigint,boolean),site_api.j5_owner_private_restore(uuid,text,jsonb)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
RESET ROLE;

REVOKE CREATE ON SCHEMA site_private,site_api FROM ecv_s3_command_writer;
DO $permissions$
DECLARE writer oid:='ecv_s3_command_writer'::regrole;
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    WHERE p.oid='site_api.j5_owner_private_restore(uuid,text,jsonb)'::regprocedure
      AND (p.proowner<>writer OR a.grantee<>writer))
 OR EXISTS(SELECT FROM pg_namespace n WHERE n.nspname IN ('site_private','site_data','site_api')
    AND has_schema_privilege(writer,n.oid,'CREATE'))
 OR EXISTS(SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
    WHERE c.oid IN ('site_private.j5_restore_runtime'::regclass,'site_private.j5_restore_receipts'::regclass)
      AND a.grantee<>c.relowner AND NOT(a.grantee=writer AND NOT a.is_grantable AND
       (a.privilege_type='SELECT' OR (a.privilege_type='INSERT' AND c.relname='j5_restore_receipts'))))
 THEN RAISE EXCEPTION 'PRIVATE_RESTORE_ACL_SCOPE'; END IF;
END;
$permissions$;
REVOKE ecv_s3_owner,ecv_s3_authz_reader,ecv_s3_grant_writer,ecv_s3_command_writer,ecv_owner_reference_writer
 FROM postgres GRANTED BY postgres RESTRICT;
DO $cleanup$
BEGIN
 IF EXISTS(SELECT FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.roleid
   WHERE r.rolname IN ('ecv_s3_owner','ecv_s3_authz_reader','ecv_s3_grant_writer',
      'ecv_s3_command_writer','ecv_owner_reference_writer')
      AND m.member='postgres'::regrole AND m.grantor=m.member)
 THEN RAISE EXCEPTION 'PRIVATE_RESTORE_ROLE_CLEANUP'; END IF;
END;
$cleanup$;
COMMIT;
