-- Install after 01 on the approved isolated target. No capability is opened.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
BEGIN
  IF session_user<>'supabase_admin' OR current_user<>session_user
    OR current_database()<>'ecv_s411_local'
    OR current_setting('ecv.s411_target',true) IS DISTINCT FROM 's411-local-candidate'
    OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
    OR current_setting('server_version_num')::integer / 10000<>17
    OR NOT EXISTS(SELECT FROM site_private.s411_publication_runtime WHERE singleton AND NOT enabled)
    OR EXISTS(SELECT FROM site_private.s411_publication_grants)
    OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
    OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime
        WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
    OR EXISTS(SELECT FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','authenticator','service_role')
       AND (has_function_privilege(r.oid,'site_api.publish_site(uuid,jsonb,text)','EXECUTE')
         OR has_function_privilege(r.oid,'site_api.unpublish_site(uuid,jsonb,text)','EXECUTE')))
    OR has_schema_privilege('ecv_s3_command_writer','site_api','CREATE')
    OR has_schema_privilege('ecv_s3_command_writer','site_private','CREATE')
    OR has_schema_privilege('ecv_s3_integrity','site_private','CREATE')
  THEN RAISE EXCEPTION 'S411_CLOSED_LOCAL_TARGET_REQUIRED' USING ERRCODE='42501'; END IF;
END;
$guard$;

-- Legacy rows keep their identity. A new-format row still carries the S3.6
-- Introduction digest and has a required, immutable complete-text companion.
ALTER TABLE site_data.published_snapshots ADD COLUMN s411_extended boolean NOT NULL DEFAULT false;
ALTER TABLE site_data.published_snapshots DROP CONSTRAINT published_snapshots_site_id_source_draft_revision_key;
CREATE UNIQUE INDEX s411_legacy_snapshot_source ON site_data.published_snapshots(site_id,source_draft_revision)
  WHERE NOT s411_extended;
CREATE TABLE site_private.s411_snapshot_text (
  site_id uuid NOT NULL,
  snapshot_id uuid NOT NULL,
  basis jsonb NOT NULL CHECK (jsonb_typeof(basis)='object'),
  material jsonb NOT NULL CHECK (jsonb_typeof(material)='object' AND octet_length(material::text)<=4000000),
  public_text jsonb NOT NULL CHECK (jsonb_typeof(public_text)='object' AND octet_length(public_text::text)<=131072),
  PRIMARY KEY(site_id,snapshot_id),
  UNIQUE(site_id,basis),
  FOREIGN KEY(site_id,snapshot_id) REFERENCES site_data.published_snapshots(site_id,id) ON DELETE RESTRICT
);
ALTER TABLE site_private.s411_snapshot_text OWNER TO ecv_s3_owner;
ALTER TABLE site_private.s411_snapshot_text ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.s411_snapshot_text FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.s411_snapshot_text FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT,INSERT ON site_private.s411_snapshot_text TO ecv_s3_command_writer;
GRANT SELECT ON site_private.s411_snapshot_text TO ecv_s3_integrity;
CREATE POLICY s411_material_integrity ON site_private.s411_snapshot_text FOR SELECT TO ecv_s3_integrity USING (true);
CREATE POLICY s411_material_read ON site_private.s411_snapshot_text FOR SELECT TO ecv_s3_command_writer
  USING (site_private.business_qualified() AND site_private.business_site_complete(site_id));
CREATE POLICY s411_material_append ON site_private.s411_snapshot_text FOR INSERT TO ecv_s3_command_writer
  WITH CHECK (site_private.business_qualified() AND site_private.business_site_complete(site_id));
CREATE TRIGGER s411_material_immutable BEFORE UPDATE OR DELETE ON site_private.s411_snapshot_text
  FOR EACH ROW EXECUTE FUNCTION site_private.reject_mutation();
CREATE TRIGGER s411_material_no_truncate BEFORE TRUNCATE ON site_private.s411_snapshot_text
  EXECUTE FUNCTION site_private.reject_mutation();

GRANT CREATE ON SCHEMA site_private TO ecv_s3_integrity;
CREATE FUNCTION site_private.s411_assert_snapshot_pair() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE parent_extended boolean; material_exists boolean; snapshot_key uuid;
BEGIN
  IF TG_TABLE_NAME='published_snapshots' THEN snapshot_key:=NEW.id;
  ELSE snapshot_key:=NEW.snapshot_id; END IF;
  SELECT s411_extended INTO STRICT parent_extended FROM site_data.published_snapshots
    WHERE (site_id,id)=(NEW.site_id,snapshot_key);
  SELECT EXISTS(SELECT FROM site_private.s411_snapshot_text WHERE (site_id,snapshot_id)=(NEW.site_id,snapshot_key))
    INTO material_exists;
  IF parent_extended IS DISTINCT FROM material_exists
  THEN RAISE EXCEPTION 'S411_SNAPSHOT_PAIR_REQUIRED' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END;
$fn$;
ALTER FUNCTION site_private.s411_assert_snapshot_pair() OWNER TO ecv_s3_integrity;
REVOKE ALL ON FUNCTION site_private.s411_assert_snapshot_pair() FROM PUBLIC,anon,authenticated,authenticator,service_role;
REVOKE CREATE ON SCHEMA site_private FROM ecv_s3_integrity;
CREATE CONSTRAINT TRIGGER s411_parent_effect AFTER INSERT ON site_data.published_snapshots
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION site_private.s411_assert_snapshot_pair();
CREATE CONSTRAINT TRIGGER s411_material_effect AFTER INSERT ON site_private.s411_snapshot_text
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION site_private.s411_assert_snapshot_pair();

-- A domain can be read/locked by the transaction, while only the approved
-- operator may change its mapped state. Existing creation policies are intact.
GRANT SELECT(site_id,hostname_normalized,state,verified_at,is_primary),UPDATE(verified_at)
  ON site_data.site_domains TO ecv_s3_command_writer;
CREATE POLICY s411_domain_read ON site_data.site_domains FOR SELECT TO ecv_s3_command_writer
  USING (site_private.business_qualified() AND site_private.business_site_complete(site_id));
CREATE POLICY s411_domain_lock ON site_data.site_domains FOR UPDATE TO ecv_s3_command_writer
  USING (site_private.business_qualified() AND site_private.business_site_complete(site_id)) WITH CHECK (false);

GRANT CREATE ON SCHEMA site_private,site_api TO ecv_s3_command_writer;
CREATE FUNCTION site_private.s411_basis(capture jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $fn$
  SELECT jsonb_build_object('introduction',capture->'draftRevision') ||
         (SELECT jsonb_object_agg(key,value->'revision') FROM jsonb_each(capture->'sections'));
$fn$;

CREATE FUNCTION site_private.s411_public_text(capture jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $fn$
  SELECT jsonb_object_agg(lang,jsonb_build_object(
    'name',coalesce(capture #>> ARRAY['sections','profile','content','translations',lang,'name'],''),
    'introduction',CASE WHEN capture->'draftRevision'='0'::jsonb AND
         capture #>> '{introduction,entries,0,translations,zh}'='请填写个人介绍。' AND
         capture #>> '{introduction,entries,0,translations,en}'='Add your introduction.'
      THEN '' ELSE coalesce(capture #>> ARRAY['introduction','entries','0','translations',lang],'') END))
  FROM unnest(ARRAY['zh','en']) AS locale(lang);
$fn$;

CREATE FUNCTION site_private.s411_vector(expected jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path='' AS $fn$
DECLARE keys constant text[]:=ARRAY['introduction','profile','contact','links','site-text','education','experience','projects','skills','awards'];
  vector text;
BEGIN
  IF jsonb_typeof(expected) IS DISTINCT FROM 'object' OR NOT expected ?& keys
     OR (SELECT count(*) FROM jsonb_object_keys(expected))<>cardinality(keys)
  THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;
  SELECT string_agg(to_json(k)::text||':'||site_private.s36_uint(expected->k)::text,',' ORDER BY position)
    INTO vector FROM unnest(keys) WITH ORDINALITY AS parts(k,position);
  RETURN '{'||vector||'}';
END;
$fn$;

CREATE FUNCTION site_private.s411_command(target uuid, who_uid uuid, who_sid uuid, command jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path='' AS $fn$
DECLARE common constant text[]:=ARRAY['action','requestId','publicationRevision'];
  args text[]; kind text; vector text:=''; old_id jsonb; rev bigint;
BEGIN
  kind:=command->>'action';
  old_id:=command->'snapshotId';
  args:=CASE kind WHEN 'publish' THEN common||ARRAY['expected','snapshotId'] WHEN 'withdraw' THEN common END;
  IF kind='publish' AND old_id<>'null'::jsonb THEN args:=args||ARRAY['snapshotBasis']; END IF;
  IF jsonb_typeof(command) IS DISTINCT FROM 'object' OR args IS NULL OR NOT command ?& args
     OR (SELECT count(*) FROM jsonb_object_keys(command))<>cardinality(args)
     OR jsonb_typeof(command->'requestId') IS DISTINCT FROM 'string'
     OR (command->>'requestId') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
  THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;
  rev:=site_private.s36_uint(command->'publicationRevision');
  IF kind='publish' THEN
    IF old_id<>'null'::jsonb AND (jsonb_typeof(old_id)<>'string' OR
           (old_id #>> '{}') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$')
    THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;
    vector:=',"expected":'||site_private.s411_vector(command->'expected')||',"snapshotId":'||old_id::text;
    IF old_id<>'null'::jsonb THEN
      vector:=vector||',"snapshotBasis":'||site_private.s411_vector(command->'snapshotBasis');
    END IF;
  END IF;
  -- Same field order and digest domain as preparePublication in the Worker.
  RETURN '{"version":1,"scope":{"uid":'||to_json(who_uid)::text||',"sid":'||to_json(who_sid)::text||
    ',"siteId":'||to_json(target)::text||'},"command":{"action":'||to_json(kind)::text||
    ',"requestId":'||to_json(command->>'requestId')::text||',"publicationRevision":'||rev::text||vector||'}}';
END;
$fn$;

CREATE FUNCTION site_api.s411_owner_publication(target uuid, view_key text, command jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE who record; capture jsonb; basis jsonb; contents jsonb; selected_basis jsonb; pinned jsonb;
  pub site_data.site_publications%ROWTYPE; prior site_private.operation_requests%ROWTYPE;
  request_key uuid; operation_key uuid; snapshot_key uuid; state_key text; operation_kind text;
  canonical text; request_digest text; address text; intro_text text; intro_rev bigint;
  next_rev bigint; at_time timestamptz; changed boolean; result jsonb;
BEGIN
  IF view_key IS NULL OR view_key NOT IN ('status','submit','receipt')
     OR (view_key='status' AND command IS NOT NULL) THEN
    RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023';
  END IF;
  SELECT * INTO STRICT who FROM site_private.lock_business_qualification();
  PERFORM site_private.s411_assert_publication(target,who.uid,who.sid);
  PERFORM 1 FROM site_data.sites WHERE id=target FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501'; END IF;
  SELECT * INTO STRICT pub FROM site_data.site_publications WHERE site_id=target FOR UPDATE;

  IF view_key<>'status' THEN
    canonical:=site_private.s411_command(target,who.uid,who.sid,command);
    request_digest:=encode(extensions.digest(convert_to(canonical,'UTF8'),'sha256'),'hex');
    request_key:=(command->>'requestId')::uuid;
    SELECT * INTO prior FROM site_private.operation_requests
      WHERE site_id=target AND actor_auth_user_id=who.uid AND request_id=request_key
        AND operation IN ('publish_site','unpublish_site')
      ORDER BY created_at,id LIMIT 1;
    IF FOUND THEN
      IF prior.actor_session_id<>who.sid OR prior.canonical_request IS DISTINCT FROM canonical
         OR prior.payload_digest IS DISTINCT FROM request_digest THEN
        RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE='PT409';
      END IF;
      PERFORM site_private.s411_assert_publication(target,who.uid,who.sid);
      RETURN jsonb_build_object('state','confirmed','receipt',prior.result);
    END IF;
    IF view_key='receipt' THEN RETURN jsonb_build_object('state','unknown'); END IF;
    IF pub.publication_revision<>site_private.s36_uint(command->'publicationRevision')
    THEN RAISE EXCEPTION 'VERSION_CONFLICT' USING ERRCODE='PT409'; END IF;
  END IF;

  IF view_key='status' OR command->>'action'='publish' THEN
    -- Only the original isolated verified hostname contract is supported.
    SELECT 'https://'||hostname_normalized INTO address FROM site_data.site_domains
      WHERE site_id=target AND is_primary AND state='active' AND verified_at IS NOT NULL
        AND hostname_normalized ~ '^[a-z][a-z0-9-]{1,46}[a-z0-9]\.sites\.example\.test$'
      FOR SHARE;
    capture:=site_private.s411_capture_publication_basis(target);
    basis:=site_private.s411_basis(capture);
    contents:=jsonb_build_object('introduction',capture->'introduction','sections',capture->'sections');
    intro_rev:=(capture->>'draftRevision')::bigint;
  ELSE
    -- Withdrawal and retry remain possible if the domain or draft is unavailable.
    SELECT draft_revision INTO STRICT intro_rev FROM site_data.sites WHERE id=target;
  END IF;

  IF view_key='status' THEN
    IF pub.snapshot_id IS NOT NULL THEN
      SELECT jsonb_build_object('basis',x.basis,'material',jsonb_build_object(
          'introduction',x.material->'introduction','profile',x.material->'sections'->'profile')) INTO pinned
        FROM site_private.s411_snapshot_text x WHERE (x.site_id,x.snapshot_id)=(target,pub.snapshot_id);
      IF NOT FOUND THEN
        SELECT jsonb_build_object('basis',NULL,'material',jsonb_build_object('introduction',payload,'profile',NULL),
            'legacyIntroductionRevision',source_draft_revision) INTO STRICT pinned
          FROM site_data.published_snapshots WHERE (site_id,id)=(target,pub.snapshot_id) AND NOT s411_extended;
      END IF;
    END IF;
    PERFORM site_private.s411_assert_publication(target,who.uid,who.sid);
    RETURN jsonb_build_object('siteId',target,'revision',pub.publication_revision,'snapshotId',pub.snapshot_id,
      'savedBasis',basis,'verifiedOrigin',address,'pinned',pinned,
      'review',jsonb_build_object('introduction',capture->'introduction','profile',capture->'sections'->'profile'));
  END IF;

  IF command->>'action'='publish' THEN
    IF address IS NULL THEN RAISE EXCEPTION 'PUBLIC_ADDRESS_UNAVAILABLE' USING ERRCODE='PT409'; END IF;
    IF basis IS DISTINCT FROM command->'expected' THEN RAISE EXCEPTION 'VERSION_CONFLICT' USING ERRCODE='PT409'; END IF;
    snapshot_key:=(command->>'snapshotId')::uuid;
    IF snapshot_key IS NOT NULL THEN
      SELECT CASE WHEN p.s411_extended THEN m.basis ELSE jsonb_build_object(
          'introduction',p.source_draft_revision,'profile',0,'contact',0,'links',0,'site-text',0,
          'education',0,'experience',0,'projects',0,'skills',0,'awards',0) END INTO selected_basis
        FROM site_data.published_snapshots p
        LEFT JOIN site_private.s411_snapshot_text m ON (m.site_id,m.snapshot_id)=(p.site_id,p.id)
        WHERE (p.site_id,p.id)=(target,snapshot_key);
      IF NOT FOUND THEN RAISE EXCEPTION 'SNAPSHOT_NOT_FOUND' USING ERRCODE='42501'; END IF;
      IF selected_basis IS DISTINCT FROM command->'snapshotBasis'
      THEN RAISE EXCEPTION 'SNAPSHOT_BASIS_CONFLICT' USING ERRCODE='PT409'; END IF;
    ELSE
      SELECT snapshot_id INTO snapshot_key FROM site_private.s411_snapshot_text
        WHERE site_id=target AND s411_snapshot_text.basis=command->'expected';
      IF NOT FOUND THEN
        intro_text:=site_private.s36_history_js(target,intro_rev);
        -- Keep the frozen S3.6 Introduction guard and digest unchanged.
        INSERT INTO site_data.published_snapshots(site_id,source_draft_revision,schema_version,payload,digest,
            digest_encoding,published_by,created_at,s411_extended)
          VALUES(target,intro_rev,1,intro_text::jsonb,encode(extensions.digest(convert_to(intro_text,'UTF8'),'sha256'),'hex'),
            'js-json-stringify-v1',who.uid,clock_timestamp(),true) RETURNING id INTO snapshot_key;
        INSERT INTO site_private.s411_snapshot_text(site_id,snapshot_id,basis,material,public_text)
          VALUES(target,snapshot_key,command->'expected',contents,site_private.s411_public_text(capture));
      END IF;
    END IF;
    operation_kind:='publish_site';
  ELSE
    operation_kind:='unpublish_site';
  END IF;

  changed:=pub.snapshot_id IS DISTINCT FROM snapshot_key;
  next_rev:=pub.publication_revision+changed::integer;
  IF next_rev>9007199254740991 THEN RAISE EXCEPTION 'REVISION_EXHAUSTED' USING ERRCODE='PT409'; END IF;
  state_key:=CASE WHEN snapshot_key IS NULL THEN 'unpublished' ELSE 'published' END;
  at_time:=clock_timestamp();
  result:=jsonb_build_object('site_id',target,'requestId',request_key,'digest',request_digest,
    'pointer',jsonb_build_object('revision',next_rev,'snapshotId',snapshot_key),'changed',changed);
  INSERT INTO site_private.operation_requests(site_id,actor_auth_user_id,actor_session_id,operation,request_id,payload_digest,
      state,result_schema_version,result,expires_at,digest_encoding,canonical_request,basis_draft_revision,basis_publication_revision)
    VALUES(target,who.uid,who.sid,operation_kind,request_key,request_digest,'succeeded',1,result,at_time+interval '7 days',
      'js-json-stringify-v1',canonical,intro_rev,pub.publication_revision) RETURNING id INTO operation_key;
  IF changed THEN
    INSERT INTO site_private.publication_revisions(site_id,publication_revision,previous_revision,state,snapshot_id,operation_id,changed_at,changed_by)
      VALUES(target,next_rev,nullif(pub.publication_revision,0),state_key,snapshot_key,operation_key,at_time,who.uid);
    UPDATE site_data.site_publications SET state=state_key,snapshot_id=snapshot_key,publication_revision=next_rev,
      changed_at=at_time,changed_by=who.uid WHERE site_id=target;
    INSERT INTO site_private.text_publication_audit(site_id,operation_id,actor_auth_user_id,actor_session_id,
        action,draft_revision,publication_revision,created_at)
      VALUES(target,operation_key,who.uid,who.sid,operation_kind,intro_rev,next_rev,at_time);
    INSERT INTO site_private.publication_outbox(site_id,publication_revision,operation_id,event_type,next_attempt_at,created_at,updated_at)
      VALUES(target,next_rev,operation_key,state_key,at_time,at_time,at_time);
  END IF;
  PERFORM site_private.s411_assert_publication(target,who.uid,who.sid);
  RETURN jsonb_build_object('state','confirmed','receipt',result);
END;
$fn$;
ALTER FUNCTION site_private.s411_basis(jsonb) OWNER TO ecv_s3_command_writer;
ALTER FUNCTION site_private.s411_public_text(jsonb) OWNER TO ecv_s3_command_writer;
ALTER FUNCTION site_private.s411_vector(jsonb) OWNER TO ecv_s3_command_writer;
ALTER FUNCTION site_private.s411_command(uuid,uuid,uuid,jsonb) OWNER TO ecv_s3_command_writer;
ALTER FUNCTION site_api.s411_owner_publication(uuid,text,jsonb) OWNER TO ecv_s3_command_writer;
REVOKE ALL ON FUNCTION site_private.s411_basis(jsonb),site_private.s411_vector(jsonb),site_private.s411_public_text(jsonb),site_private.s411_command(uuid,uuid,uuid,jsonb),
  site_api.s411_owner_publication(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
REVOKE CREATE ON SCHEMA site_private,site_api FROM ecv_s3_command_writer;
COMMIT;
