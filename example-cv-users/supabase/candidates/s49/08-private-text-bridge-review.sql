-- Local candidate only. Install closed, before the existing native run opens.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $closed$
BEGIN
  IF session_user<>'supabase_admin' OR current_database()<>'ecv_s49_r02'
    OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
    OR current_setting('server_version_num')<>'170012'
    OR NOT EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled)
    OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
    OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime
      WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
    OR NOT EXISTS(SELECT FROM site_private.resume_text_runtime WHERE singleton AND NOT enabled)
    OR EXISTS(SELECT FROM site_private.s49_native_runs)
  THEN RAISE insufficient_privilege; END IF;
END;
$closed$;

CREATE SCHEMA s49_text_bridge;
REVOKE ALL ON SCHEMA s49_text_bridge FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT USAGE ON SCHEMA s49_text_bridge TO ecv_s49_owner_repository,ecv_s3_authz_reader,ecv_s3_grant_writer,ecv_s3_command_writer;

CREATE TABLE s49_text_bridge.windows (
  run_id uuid PRIMARY KEY REFERENCES site_private.s49_native_runs(id)
);
ALTER TABLE s49_text_bridge.windows ENABLE ROW LEVEL SECURITY;
ALTER TABLE s49_text_bridge.windows FORCE ROW LEVEL SECURITY;
REVOKE ALL ON s49_text_bridge.windows FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT ON s49_text_bridge.windows TO ecv_s49_owner_repository;
CREATE POLICY s49_text_window_read ON s49_text_bridge.windows FOR SELECT TO ecv_s49_owner_repository
  USING (session_user='ecv_s3_internal_api_login' AND current_setting('role',true)='authenticated');

CREATE TABLE s49_text_bridge.contexts (
  pid integer NOT NULL,
  xid xid8 NOT NULL,
  run_id uuid NOT NULL REFERENCES site_private.s49_native_runs(id),
  site_id uuid NOT NULL,
  owner_uid uuid NOT NULL,
  owner_sid uuid NOT NULL,
  grant_id uuid NOT NULL,
  PRIMARY KEY(pid,xid)
);
ALTER TABLE s49_text_bridge.contexts OWNER TO ecv_s49_owner_repository;
ALTER TABLE s49_text_bridge.contexts ENABLE ROW LEVEL SECURITY;
ALTER TABLE s49_text_bridge.contexts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON s49_text_bridge.contexts FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE POLICY s49_text_request ON s49_text_bridge.contexts TO ecv_s49_owner_repository
  USING (session_user='ecv_s3_internal_api_login' AND current_setting('role',true)='authenticated'
    AND pid=pg_backend_pid() AND xid=pg_current_xact_id_if_assigned())
  WITH CHECK (session_user='ecv_s3_internal_api_login' AND current_setting('role',true)='authenticated'
    AND pid=pg_backend_pid() AND xid=pg_current_xact_id_if_assigned());

CREATE FUNCTION s49_text_bridge.enter(target uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE actor site_private.s49_run_owners;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN RAISE insufficient_privilege; END IF;
  PERFORM pg_advisory_xact_lock_shared(3303,5);
  actor:=site_private.s49_current_owner();
  IF (target IS NOT NULL AND target IS DISTINCT FROM actor.site_id)
    OR NOT EXISTS(SELECT FROM s49_text_bridge.windows w WHERE w.run_id=actor.run_id)
  THEN RAISE insufficient_privilege; END IF;
  INSERT INTO s49_text_bridge.contexts VALUES
    (pg_backend_pid(),pg_current_xact_id(),actor.run_id,actor.site_id,actor.owner_uid,actor.owner_sid,actor.grant_id);
  RETURN actor.site_id;
END;
$fn$;
ALTER FUNCTION s49_text_bridge.enter(uuid) OWNER TO ecv_s49_owner_repository;

CREATE FUNCTION s49_text_bridge.current_site() RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE scope s49_text_bridge.contexts; actor site_private.s49_run_owners;
BEGIN
  SELECT * INTO scope FROM s49_text_bridge.contexts WHERE pid=pg_backend_pid() AND xid=pg_current_xact_id_if_assigned();
  IF NOT FOUND THEN RETURN NULL; END IF;
  actor:=site_private.s49_current_owner();
  IF NOT EXISTS(SELECT FROM s49_text_bridge.windows w WHERE w.run_id=scope.run_id)
    OR (scope.run_id,scope.site_id,scope.owner_uid,scope.owner_sid,scope.grant_id)
    IS DISTINCT FROM (actor.run_id,actor.site_id,actor.owner_uid,actor.owner_sid,actor.grant_id)
  THEN RAISE insufficient_privilege; END IF;
  RETURN scope.site_id;
END;
$fn$;
ALTER FUNCTION s49_text_bridge.current_site() OWNER TO ecv_s49_owner_repository;

CREATE FUNCTION s49_text_bridge.finish() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
  DELETE FROM s49_text_bridge.contexts WHERE pid=pg_backend_pid() AND xid=pg_current_xact_id_if_assigned();
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
END;
$fn$;
ALTER FUNCTION s49_text_bridge.finish() OWNER TO ecv_s49_owner_repository;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA s49_text_bridge FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION s49_text_bridge.enter(uuid),s49_text_bridge.finish() TO ecv_s3_command_writer;
GRANT EXECUTE ON FUNCTION s49_text_bridge.current_site() TO ecv_s3_authz_reader,ecv_s3_grant_writer,ecv_s3_command_writer;

-- Preserve the installed signatures, attributes, owners and ACLs. A mismatch
-- stops installation before any of the three qualification bodies changes.
DO $integrity$
DECLARE item record; body text; definition text; patched text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('site_private.business_identity()','1ef8902b880bb2a3c2979daf4207b0704f2db5ca08253f3ad574083882a5b6bb',
      'WHERE singleton AND enabled) THEN',
      'WHERE singleton AND enabled) AND s49_text_bridge.current_site() IS NULL THEN'),
    ('site_private.lock_proof_configuration()','bf021afe0b0056d1379ff9cc9963ac36827f30b6b2c3773289b75c69e1082b1e',
      'WHERE singleton AND enabled AND proof_verifier_ready) THEN',
      'WHERE singleton AND enabled AND proof_verifier_ready) AND s49_text_bridge.current_site() IS NULL THEN'),
    ('site_private.resume_text_authorize(uuid,text)','40b64078267961f21c089306155c500f32ead2525835ca4455e186cf826edec2',
      $before$IF NOT EXISTS (SELECT FROM site_private.resume_text_runtime WHERE singleton AND enabled)
     OR NOT EXISTS (SELECT FROM site_private.text_publication_runtime WHERE singleton AND write_enabled)
  THEN$before$,
      $after$IF (NOT EXISTS (SELECT FROM site_private.resume_text_runtime WHERE singleton AND enabled)
     OR NOT EXISTS (SELECT FROM site_private.text_publication_runtime WHERE singleton AND write_enabled))
     AND NOT coalesce(s49_text_bridge.current_site()=target,false)
  THEN$after$)
  ) AS patch(signature,sha,before,after) LOOP
    SELECT p.prosrc,pg_get_functiondef(p.oid) INTO STRICT body,definition
      FROM pg_proc p WHERE p.oid=to_regprocedure(item.signature);
    IF encode(sha256(convert_to(body,'UTF8')),'hex')<>item.sha OR
      strpos(body,item.before)=0 OR strpos(split_part(body,item.before,2),item.before)>0
    THEN RAISE EXCEPTION 'S49_TEXT_CATALOG_DRIFT'; END IF;
    patched:=replace(definition,item.before,item.after);
    EXECUTE patched;
  END LOOP;
END;
$integrity$;

CREATE FUNCTION site_api.s49_private_text(command text,args jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE target uuid; content jsonb; result jsonb;
BEGIN
  IF jsonb_typeof(args) IS DISTINCT FROM 'object' THEN RAISE insufficient_privilege; END IF;
  IF command='save_resume_text' THEN
    content:=args->'input';
    IF content->>'section' IS DISTINCT FROM 'projects' THEN RAISE insufficient_privilege; END IF;
    target:=(content->>'siteId')::uuid;
  ELSIF command IN ('read_introduction','read_resume_text','read_resume_text_operation') THEN
    target:=(args->>'target')::uuid;
  ELSIF command='read_my_resume_text' THEN
    IF (args-'section_key')<>'{}'::jsonb OR args->>'section_key' IS NULL
    THEN RAISE insufficient_privilege; END IF;
  ELSIF command IS NULL OR command NOT IN ('get_my_site','read_resume_text_preview') OR args<>'{}'::jsonb THEN
    RAISE insufficient_privilege;
  END IF;
  IF command NOT IN ('get_my_site','read_my_resume_text','read_resume_text_preview') AND target IS NULL
  THEN RAISE insufficient_privilege; END IF;
  IF command='read_resume_text_operation' AND args->>'section_key' IS DISTINCT FROM 'projects'
    THEN RAISE insufficient_privilege; END IF;
  target:=s49_text_bridge.enter(target);
  CASE command
    WHEN 'get_my_site' THEN result:=site_api.get_my_site();
    WHEN 'read_resume_text_preview' THEN
      result:=jsonb_build_object('siteId',target,'introduction',site_api.read_introduction(target),
        'sections',(SELECT jsonb_agg(site_api.read_resume_text(target,key) ORDER BY position)
          FROM unnest(ARRAY['profile','contact','links','site-text','education','experience','projects','skills','awards'])
          WITH ORDINALITY AS sections(key,position)));
    WHEN 'read_introduction' THEN result:=site_api.read_introduction(target);
    WHEN 'read_resume_text','read_my_resume_text' THEN result:=site_api.read_resume_text(target,args->>'section_key');
    WHEN 'save_resume_text' THEN result:=site_api.save_resume_text(content,args->>'canonical');
    WHEN 'read_resume_text_operation' THEN
      result:=site_api.read_resume_text_operation(target,'projects',(args->>'operation_id')::uuid,
        args->>'request_digest',(args->>'basis')::bigint);
  END CASE;
  PERFORM s49_text_bridge.finish();
  RETURN result;
END;
$fn$;
ALTER FUNCTION site_api.s49_private_text(text,jsonb) OWNER TO ecv_s3_command_writer;
REVOKE ALL ON FUNCTION site_api.s49_private_text(text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;

CREATE FUNCTION site_api.s49_catalog_context() RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $fn$
  SELECT jsonb_build_object('authority',site_api.s49_file_authority(),'catalog',site_api.s49_file_catalog());
$fn$;

CREATE FUNCTION site_api.s49_content_context(asset_key uuid,trace_key uuid) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $fn$
  SELECT jsonb_build_object('authority',site_api.s49_file_authority(),
    'asset',site_api.s49_file_ready(asset_key),'lease',site_api.s49_file_read_lease(asset_key,trace_key));
$fn$;
REVOKE ALL ON FUNCTION site_api.s49_catalog_context(),site_api.s49_content_context(uuid,uuid)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
COMMIT;
