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

-- Compose the existing Introduction writer inside the checked J5 restore.
-- The normal publication runtime remains closed and its other operations still reject.
DO $draft$
DECLARE
  body text;
  definition text;
  before_guard constant text:='IF NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND write_enabled) THEN';
  after_guard constant text:=$guard$IF NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND write_enabled)
    AND NOT coalesce(operation='save_text_draft' AND NOT read_only AND s49_text_bridge.current_site()=target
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
  PERFORM s49_text_bridge.enter(target);
  IF NOT site_private.s410_site_granted(target) THEN RAISE insufficient_privilege; END IF;
  CASE rpc_key
    WHEN 'j5_owner_appearance' THEN result:=site_api.j5_owner_appearance(target,action,command);
    WHEN 'j5_owner_method_pairs' THEN result:=site_api.j5_owner_method_pairs(target,action,command);
    WHEN 'j5_owner_site_version' THEN result:=site_api.j5_owner_site_version(target,action,command);
    WHEN 'j5_owner_private_restore' THEN result:=site_api.j5_owner_private_restore(target,action,command);
    ELSE RAISE insufficient_privilege;
  END CASE;
  IF NOT site_private.s410_site_granted(target) THEN RAISE insufficient_privilege; END IF;
  PERFORM s49_text_bridge.finish();
  RETURN result;
END;
$fn$;
ALTER FUNCTION site_api.j5_private_workspace(text,uuid,text,jsonb) OWNER TO ecv_s3_command_writer;
REVOKE ALL ON FUNCTION site_api.j5_private_workspace(text,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
COMMIT;
