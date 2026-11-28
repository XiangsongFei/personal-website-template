-- Local candidate. Browser-facing RPCs remain closed on installation.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
BEGIN
  IF current_database()<>'ecv_s49_r01' OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
     OR NOT EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled)
     OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
     OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime
       WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
     OR EXISTS(SELECT FROM site_private.s49_native_runs)
  THEN RAISE EXCEPTION 'S49_CLOSED_OWNER_READ_REQUIRED' USING ERRCODE='42501'; END IF;
END;
$guard$;

GRANT INSERT ON site_private.s49_file_revisions,site_private.s49_file_audit,site_private.s49_file_receipts TO ecv_s49_owner_repository;
DO $write$
DECLARE relation regclass;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'site_private.s49_file_revisions'::regclass,'site_private.s49_file_audit'::regclass,'site_private.s49_file_receipts'::regclass
  ] LOOP
    EXECUTE format('CREATE POLICY s49_repository_reference ON %s FOR INSERT TO ecv_s49_owner_repository WITH CHECK '
      || '(session_user = ''ecv_s3_internal_api_login'' AND current_setting(''role'',true) = ''authenticated'')',relation);
  END LOOP;
END;
$write$;

CREATE FUNCTION site_private.s49_project_ids(target uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $fn$
  SELECT coalesce(array_agg(item.record_id ORDER BY item.record_id) FILTER (WHERE item.record_scope='row'),'{}'::uuid[])
  FROM (SELECT v.content FROM site_private.resume_text_revisions v
    WHERE v.site_id=target AND v.section='projects' ORDER BY v.revision DESC LIMIT 1) latest
  CROSS JOIN LATERAL site_private.resume_text_ids('projects',latest.content) item;
$fn$;
ALTER FUNCTION site_private.s49_project_ids(uuid) OWNER TO ecv_s49_owner_repository;
REVOKE ALL ON FUNCTION site_private.s49_project_ids(uuid) FROM PUBLIC,anon,authenticated,authenticator,service_role;

CREATE FUNCTION site_api.s49_file_catalog() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE o site_private.s49_run_owners; projects uuid[];
BEGIN
  o:=site_private.s49_current_owner();
  projects:=site_private.s49_project_ids(o.site_id);
  RETURN jsonb_build_object(
    'siteId',o.site_id,'projectIds',projects,
    'capabilities',jsonb_build_object('png',true,'pdf',true),
    'revision',(SELECT coalesce(max(v.revision),0) FROM site_private.s49_file_revisions v WHERE v.site_id=o.site_id),
    'files',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',f.asset_id,'name',f.display_name,'state','ready',
        'kind',f.kind,'size',f.byte_size,'sha256',f.sha256) ORDER BY f.asset_id),'[]'::jsonb)
      FROM site_private.s49_files f JOIN site_private.s49_ready_files ready USING(site_id,asset_id)
      WHERE f.site_id=o.site_id),
    'references',(SELECT coalesce(jsonb_object_agg(current.slot,current.asset_id),'{}'::jsonb)
      FROM (SELECT DISTINCT ON (v.slot) v.slot,v.asset_id FROM site_private.s49_file_revisions v
        WHERE v.site_id=o.site_id ORDER BY v.slot,v.revision DESC) current
      WHERE current.asset_id IS NOT NULL AND (current.slot NOT LIKE 'project:%' OR substr(current.slot,9)::uuid=ANY(projects)))
  );
END;
$fn$;

CREATE FUNCTION site_api.s49_file_ready(asset_key uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE o site_private.s49_run_owners; result jsonb;
BEGIN
  o:=site_private.s49_current_owner();
  SELECT jsonb_build_object('id',f.asset_id,'name',f.display_name,'state','ready','kind',f.kind,
    'size',f.byte_size,'sha256',f.sha256,'siteId',f.site_id,'objectVersion',f.object_version,
    'nativeVersion',ready.native_version,'permitId',p.id)
  INTO result
  FROM site_private.s49_files f JOIN site_private.s49_ready_files ready USING(site_id,asset_id)
  JOIN site_private.s49_native_permits p ON (p.site_id,p.asset_id,p.prepare_key)=(f.site_id,f.asset_id,ready.upload_request_id)
  WHERE (f.site_id,f.asset_id,p.run_id,p.owner_uid,p.owner_sid,p.grant_id)=(o.site_id,asset_key,o.run_id,o.owner_uid,o.owner_sid,o.grant_id)
    AND p.revoked_at IS NULL AND p.expires_at>clock_timestamp();
  IF NOT FOUND THEN RAISE EXCEPTION 'ASSET_NOT_AVAILABLE' USING ERRCODE='PT404'; END IF;
  RETURN result;
END;
$fn$;

CREATE FUNCTION site_api.s49_file_read_lease(asset_key uuid, trace_key uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE o site_private.s49_run_owners; ready jsonb; lease_uuid uuid;
BEGIN
  IF trace_key IS NULL THEN RAISE insufficient_privilege; END IF;
  o:=site_private.s49_current_owner();
  ready:=site_api.s49_file_ready(asset_key);
  lease_uuid:=gen_random_uuid();
  INSERT INTO site_private.s49_native_leases(id,permit_id,trace_id,operation,native_version,expires_at)
  SELECT lease_uuid,permit.id,trace_key,'read',(ready->>'nativeVersion')::uuid,least(permit.expires_at,clock_timestamp()+interval '30 seconds')
    FROM site_private.s49_native_permits permit WHERE permit.id=(ready->>'permitId')::uuid;
  RETURN jsonb_build_object('id',lease_uuid,'traceId',trace_key,'uid',o.owner_uid,'sid',o.owner_sid,'role','authenticated',
    'nativeVersion',ready->>'nativeVersion','objectKey',o.site_id::text||'/'||asset_key::text||'/'||(ready->>'objectVersion')||
      CASE WHEN ready->>'kind' IN ('avatar','image') THEN '.png' ELSE '.pdf' END);
END;
$fn$;

CREATE FUNCTION site_api.s49_file_reference(
  operation_key uuid, slot_arg text, desired uuid, basis bigint, fingerprint_arg text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  o site_private.s49_run_owners;
  previous site_private.s49_file_operations;
  expected_kind text;
  current_revision bigint;
  current_asset uuid;
BEGIN
  o:=site_private.s49_current_owner();
  IF operation_key IS NULL OR basis IS NULL OR basis NOT BETWEEN 0 AND 9007199254740991
     OR fingerprint_arg IS NULL OR fingerprint_arg !~ '^[0-9a-f]{64}$'
  THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('s49.reference:'||o.site_id::text,0));
  o:=site_private.s49_current_owner();
  SELECT * INTO previous FROM site_private.s49_file_operations req
    WHERE (req.site_id,req.request_id)=(o.site_id,operation_key);
  IF FOUND THEN
    IF (previous.actor_uid,previous.actor_sid,previous.grant_id,previous.kind,previous.fingerprint)
      IS DISTINCT FROM (o.owner_uid,o.owner_sid,o.grant_id,'reference',fingerprint_arg)
    THEN RAISE EXCEPTION 'ASSET_CONFLICT' USING ERRCODE='PT409'; END IF;
    RETURN site_api.s49_file_operation(operation_key);
  END IF;
  SELECT coalesce(max(v.revision),0) INTO current_revision FROM site_private.s49_file_revisions v WHERE v.site_id=o.site_id;
  IF current_revision<>basis THEN RAISE EXCEPTION 'ASSET_CONFLICT' USING ERRCODE='PT409'; END IF;

  IF slot_arg IN ('avatar','pdf-zh','pdf-en') THEN
    expected_kind:=slot_arg;
  ELSIF slot_arg ~ '^project:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    expected_kind:='image';
    IF NOT (substr(slot_arg,9)::uuid=ANY(site_private.s49_project_ids(o.site_id)))
    THEN RAISE EXCEPTION 'ASSET_NOT_AVAILABLE' USING ERRCODE='PT404'; END IF;
  ELSE
    RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023';
  END IF;
  IF desired IS NOT NULL AND site_api.s49_file_ready(desired)->>'kind' IS DISTINCT FROM expected_kind
  THEN RAISE EXCEPTION 'ASSET_NOT_AVAILABLE' USING ERRCODE='PT404'; END IF;

  INSERT INTO site_private.s49_file_operations(site_id,request_id,actor_uid,actor_sid,grant_id,kind,fingerprint)
    VALUES(o.site_id,operation_key,o.owner_uid,o.owner_sid,o.grant_id,'reference',fingerprint_arg);
  SELECT v.asset_id INTO current_asset FROM site_private.s49_file_revisions v
    WHERE v.site_id=o.site_id AND v.slot=slot_arg ORDER BY v.revision DESC LIMIT 1;
  IF current_asset IS DISTINCT FROM desired THEN
    current_revision:=current_revision+1;
    INSERT INTO site_private.s49_file_revisions(site_id,revision,request_id,slot,asset_id)
      VALUES(o.site_id,current_revision,operation_key,slot_arg,desired);
    INSERT INTO site_private.s49_file_audit(site_id,revision,request_id)
      VALUES(o.site_id,current_revision,operation_key);
  END IF;
  INSERT INTO site_private.s49_file_receipts(site_id,request_id,asset_id,state,revision)
    VALUES(o.site_id,operation_key,desired,'ready',current_revision);
  RETURN jsonb_strip_nulls(jsonb_build_object('requestId',operation_key,'state','ready','assetId',desired,'revision',current_revision));
END;
$fn$;

DO $acl$
DECLARE signature regprocedure;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'site_api.s49_file_catalog()'::regprocedure,'site_api.s49_file_ready(uuid)'::regprocedure,
    'site_api.s49_file_read_lease(uuid,uuid)'::regprocedure,'site_api.s49_file_reference(uuid,text,uuid,bigint,text)'::regprocedure
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO ecv_s49_owner_repository',signature);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,authenticator,service_role',signature);
  END LOOP;
END;
$acl$;
COMMIT;
