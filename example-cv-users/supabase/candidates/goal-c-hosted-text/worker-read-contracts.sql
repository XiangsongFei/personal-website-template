-- Closed, read-only Worker RPC contracts built on the frozen text and Owner functions.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
DO $closed$
BEGIN
 IF session_user<>'postgres' OR current_user<>session_user OR current_database()<>'postgres'
   OR current_setting('server_version_num')<>'170012'
   OR EXISTS(SELECT FROM pg_roles WHERE rolname LIKE 'goal_c_r3_probe_%' AND rolcanlogin)
   OR EXISTS(SELECT FROM goal_c_r3_private.scope)
   OR NOT EXISTS(SELECT FROM site_private.business_runtime
       WHERE project_ref='__GOAL_C_PROJECT_REF__' AND NOT enabled AND NOT proof_verifier_ready)
   OR EXISTS(SELECT FROM (VALUES
       ('site_api.get_my_site()','4b842a6e004ea5ba234f2f7a1a17aeeae47171126bf5cd0e6a1a13fa2bc536db'),
       ('site_api.read_text_publication_operation(uuid,text,jsonb,text)','75ea7ca7ef2555d15f11289efb96b4ccf95c9bbd3d339683c55c606c955bfd51')
     ) pins(signature,body_hash) WHERE NOT EXISTS(SELECT FROM pg_proc p
       WHERE p.oid=to_regprocedure(pins.signature) AND p.proowner='ecv_s3_command_writer'::regrole
         AND p.prosecdef AND p.proconfig=ARRAY['search_path=""']
         AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=pins.body_hash))
 THEN RAISE EXCEPTION 'UNEXPECTED_HOSTED_WORKER_READ_BASELINE'; END IF;
END
$closed$;
GRANT ecv_s3_command_writer TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
GRANT USAGE,CREATE ON SCHEMA goal_c_r3_api TO ecv_s3_command_writer;
SET LOCAL ROLE ecv_s3_command_writer;
CREATE FUNCTION goal_c_r3_api.owner_workspace_setup(action text,args jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $rpc$
DECLARE site_id text;
BEGIN
 IF action IS DISTINCT FROM 'status' OR args IS DISTINCT FROM '{}'::jsonb
 THEN RAISE insufficient_privilege; END IF;
 site_id:=site_api.get_my_site()->'site'->>'id';
 IF site_id IS NULL THEN RETURN jsonb_build_object('state','empty','creationEnabled',false); END IF;
 RETURN jsonb_build_object('state','private','siteId',site_id,'creationEnabled',false);
END
$rpc$;
CREATE FUNCTION goal_c_r3_api.read_text_publication_operation(
  target uuid,operation text,input jsonb,canonical_request text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $rpc$
BEGIN
 IF operation IS DISTINCT FROM 'save_text_draft' THEN RAISE insufficient_privilege; END IF;
 RETURN site_api.read_text_publication_operation(target,'save_text_draft',input,canonical_request);
END
$rpc$;
REVOKE ALL ON FUNCTION goal_c_r3_api.owner_workspace_setup(text,jsonb),
  goal_c_r3_api.read_text_publication_operation(uuid,text,jsonb,text) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION goal_c_r3_api.owner_workspace_setup(text,jsonb),
  goal_c_r3_api.read_text_publication_operation(uuid,text,jsonb,text) TO goal_c_r3_probe_request;
RESET ROLE;
REVOKE USAGE,CREATE ON SCHEMA goal_c_r3_api FROM ecv_s3_command_writer;
REVOKE ecv_s3_command_writer FROM postgres GRANTED BY postgres RESTRICT;
DO $acl$
BEGIN
 IF EXISTS(SELECT FROM unnest(ARRAY[
     'goal_c_r3_api.owner_workspace_setup(text,jsonb)',
     'goal_c_r3_api.read_text_publication_operation(uuid,text,jsonb,text)'
   ]) AS f(signature)
   WHERE NOT has_function_privilege('goal_c_r3_probe_request',f.signature,'EXECUTE')
      OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role',
        'goal_c_r3_probe_verifier','goal_c_r3_probe_registrar','goal_c_r3_probe_api']) AS r(rolename)
        WHERE has_function_privilege(r.rolename,f.signature,'EXECUTE')))
 THEN RAISE EXCEPTION 'UNEXPECTED_HOSTED_WORKER_READ_ACL'; END IF;
END
$acl$;
COMMIT;
