-- J9 candidate for ordinary Owner publication of a saved site version.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

DO $install$
DECLARE roles oid[]:=ARRAY['ecv_s3_owner'::regrole::oid,'ecv_s3_authz_reader'::regrole::oid,
                           'ecv_s3_grant_writer'::regrole::oid,'ecv_s3_command_writer'::regrole::oid];
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
    OR current_setting('server_version_num')<>'170011'
    OR NOT EXISTS(SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    OR (SELECT count(*) FROM pg_roles WHERE oid=ANY(roles) AND NOT
       (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit OR rolbypassrls))<>4
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=ANY(roles))<>4
    OR EXISTS(SELECT FROM pg_auth_members WHERE roleid=ANY(roles)
         AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR EXISTS(SELECT FROM unnest(roles) r(oid)
         WHERE pg_has_role(current_user,r.oid,'USAGE') OR pg_has_role(current_user,r.oid,'SET'))
 THEN RAISE EXCEPTION 'OWNER_RELEASE_INSTALL_SCOPE'; END IF;
END;
$install$;

GRANT ecv_s3_owner,ecv_s3_authz_reader,ecv_s3_grant_writer,ecv_s3_command_writer TO postgres
 WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
    AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
 OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime
     WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
 OR NOT EXISTS(SELECT FROM site_private.j5_restore_runtime WHERE singleton AND NOT enabled)
 OR (SELECT count(*) FROM pg_class WHERE oid IN
     (to_regclass('site_data.site_domains'),to_regclass('site_data.published_snapshots'),
      to_regclass('site_private.j5_site_versions'),to_regclass('site_private.publication_revisions'),
      to_regclass('site_private.publication_outbox'))
      AND relowner='ecv_s3_owner'::regrole AND relrowsecurity AND relforcerowsecurity)<>5
 OR EXISTS(SELECT FROM (VALUES
   ('site_private.s36_apply(uuid,text,jsonb,text,boolean)','f7d7e5501255e0e688327836c717bb87547cd4f9773dba49e381a02dab9ae4be'),
   ('site_private.s36_assert_authority(uuid,uuid,uuid)','b6d1bbf2c9bb881becb1bf8ed72c1ee4a75bd844b154176aa366a446c7fc920d'),
   ('site_private.s36_history_js(uuid,bigint)','5a51d31fc203eb227219c0a6b7c80dbf00afd3a18acb58dd747ec0e352667aa2')
 ) expected(signature,hash)
 WHERE NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(expected.signature)
    AND p.proowner='ecv_s3_command_writer'::regrole AND NOT p.prosecdef AND p.proconfig=ARRAY['search_path=""']
    AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=expected.hash))
 THEN RAISE EXCEPTION 'OWNER_RELEASE_PREDECESSOR'; END IF;
END;
$predecessors$;

SET LOCAL ROLE ecv_s3_owner;
-- Distinct full releases can share the same immutable Introduction revision.
ALTER TABLE site_data.published_snapshots ADD COLUMN owner_version_id uuid;
ALTER TABLE site_data.published_snapshots
 ADD CONSTRAINT owner_release_version_fk FOREIGN KEY(site_id,owner_version_id)
   REFERENCES site_private.j5_site_versions(site_id,version_id) ON DELETE RESTRICT,
 DROP CONSTRAINT published_snapshots_site_id_source_draft_revision_key;
CREATE UNIQUE INDEX s36_legacy_snapshot_source ON site_data.published_snapshots(site_id,source_draft_revision)
 WHERE owner_version_id IS NULL;
CREATE UNIQUE INDEX owner_release_snapshot_source ON site_data.published_snapshots(site_id,owner_version_id)
 WHERE owner_version_id IS NOT NULL;

CREATE TABLE site_private.owner_release_runtime (
 singleton boolean PRIMARY KEY CHECK(singleton),
 write_enabled boolean NOT NULL DEFAULT false,
 media_enabled boolean NOT NULL DEFAULT false
);
INSERT INTO site_private.owner_release_runtime(singleton) VALUES(true);
-- Proposed ingress suffix. Installation provisions zero addresses.
CREATE TABLE site_private.owner_release_addresses (
 site_id uuid PRIMARY KEY,
 domain_id uuid NOT NULL UNIQUE,
 hostname text NOT NULL UNIQUE CHECK(hostname ~ '^[a-z][a-z0-9-]{1,46}[a-z0-9]\.sites\.example-cv\.com$'),
 verified_at timestamptz NOT NULL,
 enabled boolean NOT NULL DEFAULT false,
 FOREIGN KEY(site_id,domain_id) REFERENCES site_data.site_domains(site_id,id) ON DELETE RESTRICT
);
CREATE TABLE site_private.owner_release_material (
 site_id uuid NOT NULL,
 snapshot_id uuid NOT NULL,
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object' AND octet_length(snapshot::text)<=1900000),
 media_references jsonb NOT NULL CHECK(jsonb_typeof(media_references)='array' AND jsonb_array_length(media_references)<=1000),
 PRIMARY KEY(site_id,snapshot_id),
 FOREIGN KEY(site_id,snapshot_id) REFERENCES site_data.published_snapshots(site_id,id) ON DELETE RESTRICT
);
ALTER TABLE site_private.owner_release_runtime ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.owner_release_runtime FORCE ROW LEVEL SECURITY;
ALTER TABLE site_private.owner_release_addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.owner_release_addresses FORCE ROW LEVEL SECURITY;
ALTER TABLE site_private.owner_release_material ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.owner_release_material FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.owner_release_runtime,site_private.owner_release_addresses,site_private.owner_release_material
 FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT,UPDATE(write_enabled) ON site_private.owner_release_runtime TO ecv_s3_command_writer;
GRANT SELECT,UPDATE(enabled) ON site_private.owner_release_addresses TO ecv_s3_command_writer;
GRANT SELECT,INSERT ON site_private.owner_release_material TO ecv_s3_command_writer;
GRANT SELECT(id,site_id,slug,is_primary) ON site_data.site_domains TO ecv_s3_command_writer;
GRANT CREATE ON SCHEMA site_private,site_api TO ecv_s3_command_writer;

CREATE POLICY owner_release_config_read ON site_private.owner_release_runtime FOR SELECT TO ecv_s3_command_writer USING(singleton);
CREATE POLICY owner_release_config_lock ON site_private.owner_release_runtime FOR UPDATE TO ecv_s3_command_writer
 USING(singleton) WITH CHECK(false);
CREATE POLICY owner_release_address_read ON site_private.owner_release_addresses FOR SELECT TO ecv_s3_command_writer
 USING(site_private.business_site_complete(site_id) AND site_private.business_qualified());
CREATE POLICY owner_release_address_lock ON site_private.owner_release_addresses FOR UPDATE TO ecv_s3_command_writer
 USING(site_private.business_site_complete(site_id) AND site_private.business_qualified()) WITH CHECK(false);
CREATE POLICY owner_release_reserved_domain ON site_data.site_domains FOR SELECT TO ecv_s3_command_writer
 USING(is_primary AND site_private.business_site_complete(site_id) AND site_private.business_qualified());
CREATE POLICY owner_release_material_read ON site_private.owner_release_material FOR SELECT TO ecv_s3_command_writer
 USING(site_private.business_site_complete(site_id) AND site_private.business_qualified());
CREATE POLICY owner_release_material_append ON site_private.owner_release_material FOR INSERT TO ecv_s3_command_writer
 WITH CHECK(site_private.business_site_complete(site_id) AND site_private.business_qualified()
    AND EXISTS(SELECT FROM site_data.published_snapshots n WHERE n.site_id=owner_release_material.site_id
                 AND n.id=owner_release_material.snapshot_id AND n.owner_version_id IS NOT NULL));
CREATE TRIGGER owner_release_material_immutable BEFORE UPDATE OR DELETE ON site_private.owner_release_material
 FOR EACH ROW EXECUTE FUNCTION site_private.reject_mutation();
CREATE TRIGGER owner_release_material_no_truncate BEFORE TRUNCATE ON site_private.owner_release_material
 EXECUTE FUNCTION site_private.reject_mutation();
RESET ROLE;

SET LOCAL ROLE ecv_s3_command_writer;
DO $retain_text_lane$
DECLARE definition text;
BEGIN
 SELECT pg_get_functiondef('site_private.s36_apply(uuid,text,jsonb,text,boolean)'::regprocedure) INTO STRICT definition;
 definition:=replace(definition,'site_id=target AND source_draft_revision=site.draft_revision;',
   'site_id=target AND source_draft_revision=site.draft_revision AND owner_version_id IS NULL;');
 definition:=replace(definition,'site_id=target AND id=(input->>''snapshot_id'')::uuid;',
   'site_id=target AND id=(input->>''snapshot_id'')::uuid AND owner_version_id IS NULL;');
 IF cardinality(string_to_array(definition,'AND owner_version_id IS NULL;'))<>3
 THEN RAISE EXCEPTION 'OWNER_RELEASE_TEXT_LANE'; END IF;
 EXECUTE definition;
END;
$retain_text_lane$;

CREATE FUNCTION site_api.owner_site_release(target uuid, view_key text, command jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE who record; access site_private.owner_release_runtime%ROWTYPE; live site_data.site_publications%ROWTYPE; original site_private.operation_requests%ROWTYPE;
  saved site_private.j5_site_versions%ROWTYPE;
  request_key uuid; source_key uuid; snapshot_key uuid; op_key uuid;
  operation_kind text; desired_state text; canonical text; digest text; intro_data text;
  address text; files jsonb; references_data jsonb; outcome jsonb;
  current_intro bigint; next_revision bigint; changed boolean; happened timestamptz;
BEGIN
  IF session_user<>'ecv_s3_internal_api_login' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
    OR current_setting('transaction_isolation')<>'read committed' THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO STRICT who FROM site_private.lock_business_qualification();
  PERFORM site_private.s36_assert_authority(target,who.uid,who.sid);
  SELECT * INTO STRICT access FROM site_private.owner_release_runtime WHERE singleton FOR SHARE;
  IF view_key IS NULL OR view_key NOT IN ('status','submit','receipt') OR (view_key='status' AND command IS NOT NULL)
  THEN RAISE EXCEPTION 'OWNER_RELEASE_INVALID' USING ERRCODE='22023'; END IF;

  PERFORM 1 FROM site_data.sites WHERE id=target FOR UPDATE;
  PERFORM site_private.s36_assert_authority(target,who.uid,who.sid);
  SELECT * INTO STRICT live FROM site_data.site_publications p WHERE p.site_id=target FOR UPDATE;
  SELECT draft_revision INTO STRICT current_intro FROM site_data.sites WHERE id=target;
  SELECT 'https://'||a.hostname INTO address
    FROM site_private.owner_release_addresses a JOIN site_data.site_domains d ON (d.site_id,d.id)=(a.site_id,a.domain_id)
    WHERE a.site_id=target AND a.enabled AND a.verified_at<=clock_timestamp() AND d.is_primary
      AND a.hostname=d.slug||'.sites.example-cv.com' FOR SHARE OF a;
  PERFORM site_private.s36_assert_authority(target,who.uid,who.sid);

  IF view_key='status' THEN
    IF NOT access.write_enabled THEN RAISE EXCEPTION 'OWNER_RELEASE_CLOSED' USING ERRCODE='PT503'; END IF;
    SELECT owner_version_id INTO source_key FROM site_data.published_snapshots
      WHERE (site_id,id)=(target,live.snapshot_id);
    RETURN jsonb_build_object('siteId',target,'revision',live.publication_revision,'snapshotId',live.snapshot_id,
      'sourceVersionId',source_key,'verifiedOrigin',address);
  END IF;
  IF jsonb_typeof(command) IS DISTINCT FROM 'object' OR octet_length(command::text)>4096
    OR NOT command ?& ARRAY['action','requestId','publicationRevision','sourceVersionId']
    OR command-ARRAY['action','requestId','publicationRevision','sourceVersionId']<>'{}'::jsonb
    OR (command->>'requestId') IS NULL OR (command->>'requestId') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    OR coalesce(command->>'action','') NOT IN ('publish','withdraw')
    OR (command->>'action'='withdraw' AND command->'sourceVersionId' IS DISTINCT FROM 'null'::jsonb)
    OR (command->>'action'='publish' AND (command->>'sourceVersionId' IS NULL OR
       (command->>'sourceVersionId') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'))
  THEN RAISE EXCEPTION 'OWNER_RELEASE_INVALID' USING ERRCODE='22023'; END IF;
  PERFORM site_private.s36_uint(command->'publicationRevision');
  request_key:=(command->>'requestId')::uuid;
  operation_kind:=CASE WHEN command->>'action'='publish' THEN 'publish_site' ELSE 'unpublish_site' END;
  canonical:=jsonb_build_object('operation','owner-site-release-v1','siteId',target,'owner',who.uid,'session',who.sid,'command',command)::text;
  digest:=encode(extensions.digest(convert_to(canonical,'UTF8'),'sha256'),'hex');
  SELECT * INTO original FROM site_private.operation_requests r
    WHERE r.site_id=target AND r.actor_auth_user_id=who.uid AND r.request_id=request_key
      AND r.operation IN ('publish_site','unpublish_site') ORDER BY r.created_at,r.id LIMIT 1;
  IF FOUND THEN
    IF original.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'OWNER_RELEASE_RECEIPT_EXPIRED' USING ERRCODE='PT409'; END IF;
    IF (original.actor_session_id,original.operation,original.canonical_request,original.payload_digest)
      IS DISTINCT FROM (who.sid,operation_kind,canonical,digest)
    THEN RAISE EXCEPTION 'OWNER_RELEASE_KEY_CONFLICT' USING ERRCODE='PT409'; END IF;
    PERFORM site_private.s36_assert_authority(target,who.uid,who.sid);
    RETURN jsonb_build_object('state','confirmed','receipt',original.result);
  ELSIF view_key='receipt' THEN
    RETURN jsonb_build_object('state','unknown');
  END IF;
  IF NOT access.write_enabled THEN RAISE EXCEPTION 'OWNER_RELEASE_CLOSED' USING ERRCODE='PT503'; END IF;
  IF live.publication_revision IS DISTINCT FROM site_private.s36_uint(command->'publicationRevision')
  THEN RAISE EXCEPTION 'REVISION_CONFLICT' USING ERRCODE='PT409'; END IF;

  IF operation_kind='publish_site' THEN
    IF address IS NULL THEN RAISE EXCEPTION 'OWNER_RELEASE_ADDRESS_UNVERIFIED' USING ERRCODE='PT409'; END IF;
    source_key:=(command->>'sourceVersionId')::uuid;
    SELECT * INTO saved FROM site_private.j5_site_versions v WHERE (v.site_id,v.version_id)=(target,source_key);
    IF NOT FOUND THEN RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501'; END IF;
    SELECT coalesce(jsonb_agg(item||jsonb_build_object('displayName','image.png') ORDER BY item->>'slot'),'[]'::jsonb)
      INTO files FROM jsonb_array_elements(saved.material->'files') ref(item)
      WHERE item->>'slot'='avatar' OR (item->>'slot' LIKE 'project:%'
           AND NOT coalesce(saved.material->'appearance'->'hidden' ? 'projects',false));
    IF jsonb_array_length(files)>0 AND NOT access.media_enabled
    THEN RAISE EXCEPTION 'OWNER_RELEASE_MEDIA_CLOSED' USING ERRCODE='PT503'; END IF;
    SELECT id INTO snapshot_key FROM site_data.published_snapshots
      WHERE (site_id,owner_version_id)=(target,source_key);
    IF NOT FOUND THEN
      intro_data:=site_private.s36_history_js(target,(saved.basis->>'introduction')::bigint);
      INSERT INTO site_data.published_snapshots(site_id,source_draft_revision,schema_version,payload,digest,
        digest_encoding,published_by,created_at,owner_version_id)
      VALUES(target,(saved.basis->>'introduction')::bigint,1,intro_data::jsonb,
        encode(extensions.digest(convert_to(intro_data,'UTF8'),'sha256'),'hex'),
        'js-json-stringify-v1',who.uid,clock_timestamp(),source_key) RETURNING id INTO snapshot_key;
      SELECT coalesce(jsonb_agg(jsonb_build_object('slot',item->>'slot','referenceId',gen_random_uuid())
        ORDER BY item->>'slot'),'[]'::jsonb) INTO references_data FROM jsonb_array_elements(files) ref(item);
      INSERT INTO site_private.owner_release_material(site_id,snapshot_id,snapshot,media_references)
      VALUES(target,snapshot_key,jsonb_build_object('basis',saved.basis,'material',
        saved.material||jsonb_build_object('methodPairs','[]'::jsonb,'files',files)),references_data);
    END IF;
  END IF;

  changed:=live.snapshot_id IS DISTINCT FROM snapshot_key;
  next_revision:=live.publication_revision+changed::integer;
  IF next_revision>9007199254740991 THEN RAISE EXCEPTION 'REVISION_EXHAUSTED' USING ERRCODE='PT409'; END IF;
  desired_state:=CASE WHEN snapshot_key IS NULL THEN 'unpublished' ELSE 'published' END;
  happened:=clock_timestamp();
  outcome:=jsonb_build_object('site_id',target,'requestId',request_key,'digest',digest,
    'pointer',jsonb_build_object('revision',next_revision,'snapshotId',snapshot_key),'changed',changed);
  INSERT INTO site_private.operation_requests(site_id,actor_auth_user_id,actor_session_id,operation,request_id,payload_digest,
    state,result_schema_version,result,expires_at,digest_encoding,canonical_request,basis_draft_revision,basis_publication_revision)
    VALUES(target,who.uid,who.sid,operation_kind,request_key,digest,'succeeded',1,outcome,happened+interval '7 days',
      'js-json-stringify-v1',canonical,current_intro,live.publication_revision) RETURNING id INTO op_key;
  IF changed THEN
    INSERT INTO site_private.publication_revisions(site_id,publication_revision,previous_revision,state,snapshot_id,operation_id,changed_at,changed_by)
      VALUES(target,next_revision,nullif(live.publication_revision,0),desired_state,snapshot_key,op_key,happened,who.uid);
    UPDATE site_data.site_publications SET state=desired_state,snapshot_id=snapshot_key,publication_revision=next_revision,
      changed_at=happened,changed_by=who.uid WHERE site_id=target;
    INSERT INTO site_private.text_publication_audit(site_id,operation_id,actor_auth_user_id,actor_session_id,
      action,draft_revision,publication_revision,created_at)
      VALUES(target,op_key,who.uid,who.sid,operation_kind,current_intro,next_revision,happened);
    INSERT INTO site_private.publication_outbox(site_id,publication_revision,operation_id,event_type,next_attempt_at,created_at,updated_at)
      VALUES(target,next_revision,op_key,desired_state,happened,happened,happened);
  END IF;
  PERFORM site_private.s36_assert_authority(target,who.uid,who.sid);
  RETURN jsonb_build_object('state','confirmed','receipt',outcome);
END;
$fn$;

REVOKE ALL ON FUNCTION site_api.owner_site_release(uuid,text,jsonb)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;
DO $runtime_closed$
BEGIN
 IF (SELECT count(*) FROM site_private.owner_release_runtime WHERE singleton AND NOT write_enabled AND NOT media_enabled)<>1
 THEN RAISE EXCEPTION 'OWNER_RELEASE_MUST_REMAIN_CLOSED'; END IF;
END;
$runtime_closed$;
RESET ROLE;

SET LOCAL ROLE ecv_s3_owner;
REVOKE CREATE ON SCHEMA site_private,site_api FROM ecv_s3_command_writer;
RESET ROLE;

DO $closed$
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
       WHERE p.oid='site_api.owner_site_release(uuid,text,jsonb)'::regprocedure AND a.grantee<>p.proowner)
 THEN RAISE EXCEPTION 'OWNER_RELEASE_MUST_REMAIN_CLOSED'; END IF;
END;
$closed$;

REVOKE ecv_s3_owner,ecv_s3_command_writer,ecv_s3_authz_reader,ecv_s3_grant_writer FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
