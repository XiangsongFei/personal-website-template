-- Independent extension for locally approved full releases. The S4.11
-- transaction, snapshot history, and Outbox remain in the same catalog.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';

DO $target$
BEGIN
  IF current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
    OR current_setting('ecv.j6_target',true) IS DISTINCT FROM 'j6-closed-local-candidate'
    OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
    OR NOT EXISTS(SELECT FROM site_private.s411_publication_runtime WHERE singleton AND NOT enabled)
    OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime
      WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
  THEN RAISE EXCEPTION 'J6_CLOSED_TARGET_REQUIRED' USING ERRCODE='42501'; END IF;
END;
$target$;

CREATE TABLE site_private.j6_runtime (
  singleton boolean PRIMARY KEY CHECK(singleton),
  owner_enabled boolean NOT NULL DEFAULT false,
  read_enabled boolean NOT NULL DEFAULT false,
  closes_at timestamptz,
  CHECK ((owner_enabled OR read_enabled) = (closes_at IS NOT NULL))
);
INSERT INTO site_private.j6_runtime(singleton) VALUES(true);
CREATE TABLE site_private.j6_release_material (
  site_id uuid NOT NULL,
  snapshot_id uuid NOT NULL,
  source_version_id uuid NOT NULL,
  snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object' AND octet_length(snapshot::text)<=4000000),
  media_references jsonb NOT NULL CHECK(jsonb_typeof(media_references)='array'),
  PRIMARY KEY(site_id,snapshot_id),
  UNIQUE(site_id,source_version_id),
  FOREIGN KEY(site_id,snapshot_id) REFERENCES site_data.published_snapshots(site_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(site_id,source_version_id) REFERENCES site_private.j5_site_versions(site_id,version_id) ON DELETE RESTRICT
);
ALTER TABLE site_private.j6_runtime OWNER TO ecv_s3_owner;
ALTER TABLE site_private.j6_release_material OWNER TO ecv_s3_owner;
ALTER TABLE site_private.j6_runtime ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.j6_release_material ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.j6_runtime FORCE ROW LEVEL SECURITY;
ALTER TABLE site_private.j6_release_material FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.j6_runtime,site_private.j6_release_material FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT ON site_private.j6_runtime TO ecv_s3_command_writer,ecv_s36_public_reader;
GRANT UPDATE(owner_enabled) ON site_private.j6_runtime TO ecv_s3_command_writer;
GRANT SELECT,INSERT ON site_private.j6_release_material TO ecv_s3_command_writer;
GRANT SELECT(site_id,snapshot_id,snapshot,media_references) ON site_private.j6_release_material TO ecv_s36_public_reader;
GRANT SELECT(publication_revision) ON site_data.site_publications TO ecv_s36_public_reader;
CREATE POLICY j6_runtime_read ON site_private.j6_runtime FOR SELECT TO ecv_s3_command_writer,ecv_s36_public_reader USING(singleton);
CREATE POLICY j6_runtime_lock ON site_private.j6_runtime FOR UPDATE TO ecv_s3_command_writer USING(singleton) WITH CHECK(false);
CREATE POLICY j6_owner_material ON site_private.j6_release_material FOR SELECT TO ecv_s3_command_writer
  USING(site_private.business_site_complete(site_id) AND site_private.business_qualified());
CREATE POLICY j6_owner_insert ON site_private.j6_release_material FOR INSERT TO ecv_s3_command_writer
  WITH CHECK(site_private.business_site_complete(site_id) AND site_private.business_qualified());
CREATE POLICY j6_live_material ON site_private.j6_release_material FOR SELECT TO ecv_s36_public_reader
  USING(site_private.s36_public_site_visible(site_id)
    AND EXISTS(SELECT FROM site_private.j6_runtime WHERE singleton AND read_enabled AND closes_at>clock_timestamp())
    AND EXISTS(SELECT FROM site_data.site_publications p
      WHERE (p.site_id,p.snapshot_id)=(j6_release_material.site_id,j6_release_material.snapshot_id) AND p.state='published'));
CREATE TRIGGER j6_material_immutable BEFORE UPDATE OR DELETE ON site_private.j6_release_material
  FOR EACH ROW EXECUTE FUNCTION site_private.reject_mutation();
CREATE TRIGGER j6_material_no_truncate BEFORE TRUNCATE ON site_private.j6_release_material
  EXECUTE FUNCTION site_private.reject_mutation();

CREATE FUNCTION site_api.j6_owner_release(target uuid, view_key text, command jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE who record; live site_data.site_publications%ROWTYPE; original site_private.operation_requests%ROWTYPE;
  saved site_private.j5_site_versions%ROWTYPE;
  request_key uuid; source_key uuid; snapshot_key uuid; op_key uuid;
  operation_kind text; desired_state text; canonical text; digest text; intro_data text;
  address text; intro_review jsonb; data jsonb; references_data jsonb; outcome jsonb;
  current_intro bigint; next_revision bigint; changed boolean; happened timestamptz;
BEGIN
  SELECT * INTO STRICT who FROM site_private.lock_business_qualification();
  PERFORM site_private.s411_assert_publication(target,who.uid,who.sid);
  PERFORM 1 FROM site_private.j6_runtime WHERE singleton AND owner_enabled AND closes_at>clock_timestamp() FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'J6_PUBLISH_CLOSED' USING ERRCODE='PT503'; END IF;
  IF view_key IS NULL OR view_key NOT IN ('status','submit','receipt') OR (view_key='status' AND command IS NOT NULL)
  THEN RAISE EXCEPTION 'J6_PUBLISH_INVALID' USING ERRCODE='22023'; END IF;

  PERFORM 1 FROM site_data.sites WHERE id=target FOR UPDATE;
  PERFORM site_private.s411_assert_publication(target,who.uid,who.sid);
  SELECT * INTO STRICT live FROM site_data.site_publications p WHERE p.site_id=target FOR UPDATE;
  SELECT draft_revision INTO STRICT current_intro FROM site_data.sites WHERE id=target;
  SELECT 'https://'||hostname_normalized INTO address FROM site_data.site_domains
    WHERE site_id=target AND is_primary AND state='active' AND verified_at IS NOT NULL
      AND hostname_normalized ~ '^[a-z][a-z0-9-]{1,46}[a-z0-9]\.sites\.example\.test$' FOR SHARE;
  IF NOT EXISTS(SELECT FROM site_private.j6_runtime WHERE singleton AND owner_enabled AND closes_at>clock_timestamp())
  THEN RAISE EXCEPTION 'J6_PUBLISH_CLOSED' USING ERRCODE='PT503'; END IF;

  IF view_key='status' THEN
    SELECT source_version_id INTO source_key FROM site_private.j6_release_material
      WHERE (site_id,snapshot_id)=(target,live.snapshot_id);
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
  THEN RAISE EXCEPTION 'J6_PUBLISH_INVALID' USING ERRCODE='22023'; END IF;
  PERFORM site_private.s36_uint(command->'publicationRevision');
  request_key:=(command->>'requestId')::uuid;
  operation_kind:=CASE WHEN command->>'action'='publish' THEN 'publish_site' ELSE 'unpublish_site' END;
  canonical:=jsonb_build_object('operation','j6-public-release-v1','siteId',target,'owner',who.uid,'session',who.sid,'command',command)::text;
  digest:=encode(extensions.digest(convert_to(canonical,'UTF8'),'sha256'),'hex');
  SELECT * INTO original FROM site_private.operation_requests r
    WHERE r.site_id=target AND r.actor_auth_user_id=who.uid AND r.request_id=request_key
      AND r.operation IN ('publish_site','unpublish_site') ORDER BY r.created_at,r.id LIMIT 1;
  IF FOUND THEN
    IF (original.actor_session_id,original.operation,original.canonical_request,original.payload_digest)
      IS DISTINCT FROM (who.sid,operation_kind,canonical,digest)
    THEN RAISE EXCEPTION 'J6_KEY_CONFLICT' USING ERRCODE='PT409'; END IF;
    PERFORM site_private.s411_assert_publication(target,who.uid,who.sid);
    IF NOT EXISTS(SELECT FROM site_private.j6_runtime WHERE singleton AND owner_enabled AND closes_at>clock_timestamp())
    THEN RAISE EXCEPTION 'J6_PUBLISH_CLOSED' USING ERRCODE='PT503'; END IF;
    RETURN jsonb_build_object('state','confirmed','receipt',original.result);
  ELSIF view_key='receipt' THEN
    RETURN jsonb_build_object('state','unknown');
  END IF;
  IF live.publication_revision IS DISTINCT FROM site_private.s36_uint(command->'publicationRevision')
  THEN RAISE EXCEPTION 'REVISION_CONFLICT' USING ERRCODE='PT409'; END IF;

  IF operation_kind='publish_site' THEN
    IF address IS NULL THEN RAISE EXCEPTION 'J6_ADDRESS_MISSING' USING ERRCODE='PT409'; END IF;
    source_key:=(command->>'sourceVersionId')::uuid;
    SELECT * INTO saved FROM site_private.j5_site_versions v WHERE (v.site_id,v.version_id)=(target,source_key);
    IF NOT FOUND THEN RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501'; END IF;
    SELECT snapshot_id INTO snapshot_key FROM site_private.j6_release_material
      WHERE (site_id,source_version_id)=(target,source_key);
    IF NOT FOUND THEN
      intro_data:=site_private.s36_history_js(target,(saved.basis->>'introduction')::bigint);
      data:=jsonb_build_object('introduction',saved.material->'introduction','sections',
        (SELECT jsonb_object_agg(section,jsonb_build_object('revision',revision,'content',saved.material->'sections'->section))
          FROM jsonb_each(saved.basis->'sections') AS section_basis(section,revision)));
      intro_review:=data||jsonb_build_object('draftRevision',saved.basis->'introduction');
      INSERT INTO site_data.published_snapshots(site_id,source_draft_revision,schema_version,payload,digest,digest_encoding,published_by,created_at,s411_extended)
        VALUES(target,(saved.basis->>'introduction')::bigint,1,intro_data::jsonb,encode(extensions.digest(convert_to(intro_data,'UTF8'),'sha256'),'hex'),
          'js-json-stringify-v1',who.uid,clock_timestamp(),true) RETURNING id INTO snapshot_key;
      INSERT INTO site_private.s411_snapshot_text(site_id,snapshot_id,basis,material,public_text)
        VALUES(target,snapshot_key,saved.basis||jsonb_build_object('j6SourceVersion',source_key),data,site_private.s411_public_text(intro_review));
      SELECT coalesce(jsonb_agg(jsonb_build_object('slot',item->>'slot','referenceId',gen_random_uuid())
        ORDER BY item->>'slot'),'[]'::jsonb) INTO references_data
        FROM jsonb_array_elements(saved.material->'files') AS ref(item)
        WHERE item->>'slot'='avatar' OR (item->>'slot' LIKE 'project:%'
          AND NOT coalesce(saved.material->'appearance'->'hidden' ? 'projects',false));
      -- The anonymous binding never receives PDF paths, share credentials,
      -- pair links, or private file names. The Worker projects the ten columns.
      INSERT INTO site_private.j6_release_material(site_id,snapshot_id,source_version_id,snapshot,media_references)
        VALUES(target,snapshot_key,source_key,jsonb_build_object('basis',saved.basis,'material',
          saved.material||jsonb_build_object('files',(
            SELECT coalesce(jsonb_agg(ref.item||jsonb_build_object('displayName','image.png') ORDER BY ref.item->>'slot'),'[]'::jsonb)
            FROM jsonb_array_elements(saved.material->'files') AS ref(item) WHERE EXISTS(
              SELECT FROM jsonb_array_elements(references_data) wanted WHERE wanted->>'slot'=ref.item->>'slot')),
            'methodPairs','[]'::jsonb)),references_data);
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
  PERFORM site_private.s411_assert_publication(target,who.uid,who.sid);
  IF NOT EXISTS(SELECT FROM site_private.j6_runtime WHERE singleton AND owner_enabled AND closes_at>clock_timestamp())
  THEN RAISE EXCEPTION 'J6_PUBLISH_CLOSED' USING ERRCODE='PT503'; END IF;
  RETURN jsonb_build_object('state','confirmed','receipt',outcome);
END;
$fn$;

CREATE FUNCTION site_api.j6_current_public_release(hostname text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE result jsonb;
BEGIN
  IF hostname IS NULL OR hostname !~ '^[a-z][a-z0-9-]{1,46}[a-z0-9]\.sites\.example\.test$'
  THEN RAISE EXCEPTION 'PUBLIC_NOT_FOUND' USING ERRCODE='PT404'; END IF;
  SELECT jsonb_build_object('origin','https://'||d.hostname_normalized,'siteId',p.site_id,
    'snapshotId',p.snapshot_id,'publicationRevision',p.publication_revision,'snapshot',r.snapshot,'references',r.media_references)
  INTO result FROM site_data.site_domains d
    JOIN site_data.site_publications p ON p.site_id=d.site_id AND p.state='published'
    JOIN site_private.j6_release_material r ON (r.site_id,r.snapshot_id)=(p.site_id,p.snapshot_id)
  WHERE d.hostname_normalized=hostname AND d.is_primary AND d.state='active' AND d.verified_at IS NOT NULL
    AND site_private.s36_public_site_visible(d.site_id)
    AND EXISTS(SELECT FROM site_private.j6_runtime WHERE singleton AND read_enabled AND closes_at>clock_timestamp());
  IF result IS NULL THEN RAISE EXCEPTION 'PUBLIC_NOT_FOUND' USING ERRCODE='PT404'; END IF;
  RETURN result;
END;
$fn$;

ALTER FUNCTION site_api.j6_owner_release(uuid,text,jsonb) OWNER TO ecv_s3_command_writer;
ALTER FUNCTION site_api.j6_current_public_release(text) OWNER TO ecv_s36_public_reader;
REVOKE ALL ON FUNCTION site_api.j6_owner_release(uuid,text,jsonb),site_api.j6_current_public_release(text)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
COMMIT;
