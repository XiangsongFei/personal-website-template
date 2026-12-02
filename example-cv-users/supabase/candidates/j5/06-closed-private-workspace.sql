-- Installs a closed adapter over the qualified private-text transaction.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $target$
BEGIN
  IF session_user<>'supabase_admin' OR current_user<>session_user
    OR current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
    OR current_setting('server_version_num')<>'170012'
    OR current_setting('ecv.j5_target',true) IS DISTINCT FROM 'j5-closed-local-candidate'
    OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
    OR NOT EXISTS(SELECT FROM site_private.resume_text_runtime WHERE singleton AND NOT enabled)
    OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
    OR NOT EXISTS(SELECT FROM site_private.s410_history_runtime WHERE singleton AND NOT read_enabled AND NOT joint_qualification)
    OR NOT EXISTS(SELECT FROM site_private.j5_restore_runtime WHERE singleton AND NOT enabled)
    OR EXISTS(SELECT FROM s49_text_bridge.windows)
  THEN RAISE EXCEPTION 'J5_CLOSED_TARGET_REQUIRED' USING ERRCODE='42501'; END IF;
END;
$target$;

-- Only the J5 definer owns this transaction marker. It adds no capability
-- to ordinary Storage or S4.9 RPCs on published sites.
CREATE TABLE site_private.j5_workspace_contexts (
  pid integer NOT NULL,
  xid xid8 NOT NULL,
  site_id uuid NOT NULL,
  PRIMARY KEY(pid,xid)
);
ALTER TABLE site_private.j5_workspace_contexts ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.j5_workspace_contexts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.j5_workspace_contexts FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT,INSERT,DELETE ON site_private.j5_workspace_contexts TO ecv_s3_command_writer;
GRANT SELECT ON site_private.j5_workspace_contexts TO ecv_s49_owner_repository;
CREATE POLICY j5_workspace_context_write ON site_private.j5_workspace_contexts TO ecv_s3_command_writer
  USING (session_user='ecv_s3_internal_api_login' AND current_setting('role',true)='authenticated'
    AND pid=pg_backend_pid() AND xid=pg_current_xact_id_if_assigned())
  WITH CHECK (session_user='ecv_s3_internal_api_login' AND current_setting('role',true)='authenticated'
    AND pid=pg_backend_pid() AND xid=pg_current_xact_id_if_assigned());
CREATE POLICY j5_workspace_context_read ON site_private.j5_workspace_contexts FOR SELECT TO ecv_s49_owner_repository
  USING (session_user='ecv_s3_internal_api_login' AND current_setting('role',true)='authenticated'
    AND pid=pg_backend_pid() AND xid=pg_current_xact_id_if_assigned());

-- The handoff pins committed files for references only. It confers no right
-- to reuse a source Permit, obtain Storage bytes or create native objects.
CREATE TABLE site_private.j5_file_handoffs (
  workspace_run_id uuid NOT NULL REFERENCES site_private.s49_native_runs(id),
  source_run_id uuid NOT NULL REFERENCES site_private.s49_native_runs(id),
  site_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  object_version uuid NOT NULL,
  native_version uuid NOT NULL,
  PRIMARY KEY(workspace_run_id,site_id,asset_id),
  CHECK(workspace_run_id<>source_run_id)
);
ALTER TABLE site_private.j5_file_handoffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.j5_file_handoffs FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.j5_file_handoffs FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT ON site_private.j5_file_handoffs TO ecv_s49_owner_repository;
CREATE POLICY j5_file_handoff_read ON site_private.j5_file_handoffs FOR SELECT TO ecv_s49_owner_repository
  USING (EXISTS(SELECT FROM site_private.j5_workspace_contexts c
    WHERE (c.pid,c.xid,c.site_id)=(pg_backend_pid(),pg_current_xact_id_if_assigned(),j5_file_handoffs.site_id)));

DO $reference$
DECLARE body text; definition text;
  before_guard constant text:=$guard$IF desired IS NOT NULL AND site_api.s49_file_ready(desired)->>'kind' IS DISTINCT FROM expected_kind$guard$;
  after_guard constant text:=$guard$IF desired IS NOT NULL AND (CASE WHEN EXISTS(
      SELECT FROM site_private.j5_file_handoffs h
      JOIN site_private.s49_files f ON (f.site_id,f.asset_id,f.object_version)=(h.site_id,h.asset_id,h.object_version)
      JOIN site_private.s49_ready_files r ON (r.site_id,r.asset_id,r.object_version,r.native_version)=
        (h.site_id,h.asset_id,h.object_version,h.native_version)
      WHERE (h.workspace_run_id,h.site_id,h.asset_id,f.kind)=(o.run_id,o.site_id,desired,expected_kind)
    ) THEN false ELSE site_api.s49_file_ready(desired)->>'kind' IS DISTINCT FROM expected_kind END)$guard$;
BEGIN
  SELECT p.prosrc,pg_get_functiondef(p.oid) INTO STRICT body,definition
  FROM pg_proc p WHERE p.oid='site_api.s49_file_reference(uuid,text,uuid,bigint,text)'::regprocedure
    AND p.proowner='ecv_s49_owner_repository'::regrole AND p.prosecdef;
  IF encode(sha256(convert_to(body,'UTF8')),'hex')<>'a404bb5f8474c529b4f65605aea4ab1a1cd0d1761079da26e0e8e0c1839f3b4f'
    OR strpos(body,before_guard)=0 OR strpos(split_part(body,before_guard,2),before_guard)>0
  THEN RAISE EXCEPTION 'J5_REFERENCE_CATALOG_DRIFT' USING ERRCODE='42501'; END IF;
  EXECUTE replace(definition,before_guard,after_guard);
END;
$reference$;

DO $owner$
DECLARE
  body text;
  definition text;
  before_guard constant text:='AND pub.state=''unpublished''';
  after_guard constant text:=$guard$AND (pub.state='unpublished' OR (pub.state='published'
      AND EXISTS(SELECT FROM site_private.j5_workspace_contexts c
        WHERE (c.pid,c.xid,c.site_id)=(pg_backend_pid(),pg_current_xact_id_if_assigned(),o.site_id))))$guard$;
BEGIN
  SELECT p.prosrc,pg_get_functiondef(p.oid) INTO STRICT body,definition
  FROM pg_proc p WHERE p.oid='site_private.s49_current_owner()'::regprocedure
    AND p.proowner='ecv_s49_owner_repository'::regrole AND NOT p.prosecdef;
  IF encode(sha256(convert_to(body,'UTF8')),'hex')<>'d790f2f341fbbf6a3bfce4be666f07a6f9c2fb5ea74cbb075d70b12dc83667df'
    OR strpos(body,before_guard)=0 OR strpos(split_part(body,before_guard,2),before_guard)>0
  THEN RAISE EXCEPTION 'J5_OWNER_CATALOG_DRIFT' USING ERRCODE='42501'; END IF;
  EXECUTE replace(definition,before_guard,after_guard);
END;
$owner$;

-- Compose the existing Introduction writer inside the checked J5 restore.
-- The normal publication runtime remains closed and its other operations still reject.
DO $draft$
DECLARE
  body text;
  definition text;
  before_guard constant text:='IF NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND write_enabled) THEN';
  after_guard constant text:=$guard$IF NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND write_enabled)
    AND NOT coalesce(operation='save_text_draft' AND NOT read_only AND s49_text_bridge.current_site()=target
      AND EXISTS(SELECT FROM site_private.j5_workspace_contexts c
        WHERE (c.pid,c.xid,c.site_id)=(pg_backend_pid(),pg_current_xact_id_if_assigned(),target))
      AND site_private.s410_site_granted(target)
      AND EXISTS(SELECT FROM site_private.j5_restore_runtime WHERE singleton AND enabled),false) THEN$guard$;
BEGIN
  SELECT p.prosrc,pg_get_functiondef(p.oid) INTO STRICT body,definition
  FROM pg_proc p WHERE p.oid='site_private.s36_apply(uuid,text,jsonb,text,boolean)'::regprocedure
    AND p.proowner='ecv_s3_command_writer'::regrole AND NOT p.prosecdef;
  IF encode(sha256(convert_to(body,'UTF8')),'hex')<>'f7d7e5501255e0e688327836c717bb87547cd4f9773dba49e381a02dab9ae4be'
    OR strpos(body,before_guard)=0 OR strpos(split_part(body,before_guard,2),before_guard)>0
  THEN RAISE EXCEPTION 'J5_DRAFT_WRITER_CATALOG_DRIFT' USING ERRCODE='42501'; END IF;
  EXECUTE replace(definition,before_guard,after_guard);
END;
$draft$;

CREATE FUNCTION site_api.j5_private_workspace(rpc_key text,target uuid,action text,command jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE result jsonb;
BEGIN
  IF target IS NULL THEN RAISE insufficient_privilege; END IF;
  PERFORM pg_advisory_xact_lock_shared(3410,1);
  INSERT INTO site_private.j5_workspace_contexts(pid,xid,site_id)
    VALUES(pg_backend_pid(),pg_current_xact_id(),target);
  PERFORM s49_text_bridge.enter(target);
  IF NOT site_private.s410_site_granted(target) THEN RAISE insufficient_privilege; END IF;
  IF rpc_key='s410_read_history' THEN
    IF command?'include_publication' THEN RAISE insufficient_privilege; END IF;
    -- History enters its own bridge and performs the final recheck.
    PERFORM s49_text_bridge.finish();
    result:=site_api.s410_read_history(action,command);
  ELSE
    CASE rpc_key
      WHEN 'get_my_site' THEN result:=site_api.get_my_site();
      WHEN 'read_introduction' THEN result:=site_api.read_introduction(target);
      WHEN 'read_resume_text' THEN result:=site_api.read_resume_text(target,command->>'section_key');
      WHEN 'j5_owner_appearance' THEN result:=site_api.j5_owner_appearance(target,action,command);
      WHEN 'j5_owner_method_pairs' THEN result:=site_api.j5_owner_method_pairs(target,action,command);
      WHEN 'j5_owner_site_version' THEN result:=site_api.j5_owner_site_version(target,action,command);
      WHEN 'j5_owner_private_restore' THEN result:=site_api.j5_owner_private_restore(target,action,command);
      ELSE RAISE insufficient_privilege;
    END CASE;
    IF NOT site_private.s410_site_granted(target) THEN RAISE insufficient_privilege; END IF;
    PERFORM s49_text_bridge.finish();
  END IF;
  DELETE FROM site_private.j5_workspace_contexts c
    WHERE (c.pid,c.xid,c.site_id)=(pg_backend_pid(),pg_current_xact_id(),target);
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  RETURN result;
END;
$fn$;
ALTER FUNCTION site_api.j5_private_workspace(text,uuid,text,jsonb) OWNER TO ecv_s3_command_writer;
REVOKE ALL ON FUNCTION site_api.j5_private_workspace(text,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
COMMIT;
