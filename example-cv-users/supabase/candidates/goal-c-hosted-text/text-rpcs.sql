-- Retargeted, closed test transport for the six existing text RPCs.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
GRANT ecv_s3_owner TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;
DO $guard$ BEGIN
 IF current_database()<>'postgres' OR current_user<>'postgres' OR session_user<>current_user
    OR current_setting('server_version_num')<>'170012'
    OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton
      AND project_ref='__GOAL_C_PROJECT_REF__' AND NOT enabled AND NOT proof_verifier_ready)
    OR NOT EXISTS(SELECT FROM site_private.resume_text_runtime WHERE singleton AND NOT enabled)
    OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime
      WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
    OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('goal_c_r3_probe_api','goal_c_r3_probe_request')
      AND (rolcanlogin OR pg_has_role(oid,'authenticated','MEMBER')))
    OR EXISTS(SELECT FROM (VALUES
      ('site_api.read_introduction(uuid)','c6e560e005a0b7b5950c6af1965eb6a508e05be3839a8194bc614398eddd9be6'),
      ('site_api.save_text_draft(uuid,jsonb,text)','6e624611dab7ba7ab25067b3adc63f457fbba0b21bd27446dbf20b972dd67ab0'),
      ('site_api.read_introduction_receipt(uuid,uuid,text,bigint)','6773dd5496de8cfb447ee00c1e36996858eead955eb68dffc07070754287cf74'),
      ('site_api.read_resume_text(uuid,text)','228383328f4220efebe18d44bab89803676f9a14cc79376d7cfb122dfa4d9fa6'),
      ('site_api.save_resume_text(jsonb,text)','9f22cc7623f62b192973a348931e456574c7b56eeb1e77bb87d8cb9663804bbc'),
      ('site_api.read_resume_text_operation(uuid,text,uuid,text,bigint)','bb7df1ade0327b1c29b505b58f32845b9e84dd1c772ac1fee9e13e56f614ed57')
    ) expected(signature,body_hash) WHERE NOT EXISTS(SELECT FROM pg_proc p
      WHERE p.oid=to_regprocedure(expected.signature) AND p.proowner='ecv_s3_command_writer'::regrole
        AND p.prosecdef AND p.proconfig=ARRAY['search_path=""']
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=expected.body_hash))
 THEN RAISE EXCEPTION 'S3_R3_TEXT_CANDIDATE_SCOPE'; END IF;
END $guard$;
GRANT ecv_s3_command_writer TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
GRANT USAGE,CREATE ON SCHEMA goal_c_r3_api TO ecv_s3_command_writer;
SET LOCAL ROLE ecv_s3_command_writer;
CREATE FUNCTION goal_c_r3_api.read_introduction(target uuid) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $rpc$
 SELECT site_api.read_introduction($1);
$rpc$;
CREATE FUNCTION goal_c_r3_api.save_text_draft(target uuid,input jsonb,canonical_request text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $rpc$
 SELECT site_api.save_text_draft($1,$2,$3);
$rpc$;
CREATE FUNCTION goal_c_r3_api.read_introduction_receipt(target uuid,operation_id uuid,request_digest text,basis bigint) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $rpc$
 SELECT site_api.read_introduction_receipt($1,$2,$3,$4);
$rpc$;
CREATE FUNCTION goal_c_r3_api.read_resume_text(target uuid,section_key text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $rpc$
 SELECT site_api.read_resume_text($1,$2);
$rpc$;
CREATE FUNCTION goal_c_r3_api.save_resume_text(input jsonb,canonical text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $rpc$
 SELECT site_api.save_resume_text($1,$2);
$rpc$;
CREATE FUNCTION goal_c_r3_api.read_resume_text_operation(target uuid,section_key text,operation_id uuid,request_digest text,basis bigint) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $rpc$
 SELECT site_api.read_resume_text_operation($1,$2,$3,$4,$5);
$rpc$;
REVOKE ALL ON FUNCTION
  goal_c_r3_api.read_introduction(uuid),
  goal_c_r3_api.save_text_draft(uuid,jsonb,text),
  goal_c_r3_api.read_introduction_receipt(uuid,uuid,text,bigint),
  goal_c_r3_api.read_resume_text(uuid,text),
  goal_c_r3_api.save_resume_text(jsonb,text),
  goal_c_r3_api.read_resume_text_operation(uuid,text,uuid,text,bigint)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION
  goal_c_r3_api.read_introduction(uuid),
  goal_c_r3_api.save_text_draft(uuid,jsonb,text),
  goal_c_r3_api.read_introduction_receipt(uuid,uuid,text,bigint),
  goal_c_r3_api.read_resume_text(uuid,text),
  goal_c_r3_api.save_resume_text(jsonb,text),
  goal_c_r3_api.read_resume_text_operation(uuid,text,uuid,text,bigint)
  TO goal_c_r3_probe_request;
RESET ROLE;
REVOKE USAGE,CREATE ON SCHEMA goal_c_r3_api FROM ecv_s3_command_writer;
REVOKE ecv_s3_command_writer,ecv_s3_owner FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
