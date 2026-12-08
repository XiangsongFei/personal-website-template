-- Separately approved operation after Stage 33 activation, pilot and SCRAM provisioning.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
SELECT pg_advisory_xact_lock(3303,5);
DO $target$
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
   OR current_setting('server_version_num')<>'170012'
   OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND project_ref='__GOAL_C_PROJECT_REF__')
 THEN RAISE EXCEPTION 'PHASE1_OPEN_SCOPE'; END IF;
END
$target$;
GRANT ecv_s3_owner TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;
DO $open$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
        AND project_ref='__GOAL_C_PROJECT_REF__')
   OR NOT EXISTS(SELECT FROM goal_c_r3_private.credential_fence WHERE singleton)
   OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='auth.users'::regclass
        AND tgname='ecv_owner_credential_changed' AND tgenabled='O'
        AND tgfoid='site_private.owner_record_credential_change()'::regprocedure)
   OR EXISTS(SELECT FROM goal_c_r3_private.scope)
   OR NOT EXISTS(SELECT FROM goal_c_r3_private.pilot)
   OR EXISTS(SELECT FROM goal_c_r3_private.pilot p JOIN goal_c_r3_private.credential_fence f ON f.singleton
       WHERE p.last_sid IS NOT NULL OR p.approved_until<=clock_timestamp()
         OR NOT goal_c_r3_private.live_credential(p.uid,clock_timestamp())
         OR NOT EXISTS(SELECT FROM auth.users u WHERE u.id=p.uid AND u.email_confirmed_at IS NOT NULL AND NOT u.is_anonymous)
         OR p.approved_until>clock_timestamp()+interval '24 hours'
         OR NOT EXISTS(SELECT FROM site_private.proof_generations k WHERE k.key_id=p.key_id AND k.revoked_at IS NULL
                AND k.not_before<=clock_timestamp() AND k.sign_until>=p.approved_until))
   OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('goal_c_r3_probe_api','goal_c_r3_probe_verifier','goal_c_r3_probe_registrar')
       AND rolcanlogin AND rolvaliduntil>clock_timestamp() AND rolvaliduntil<=clock_timestamp()+interval '24 hours'
       AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit) AND rolconnlimit=2)<>3
   OR NOT pg_has_role('goal_c_r3_probe_api','goal_c_r3_probe_request','SET')
   OR EXISTS(SELECT FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member
       WHERE r.rolname LIKE 'goal_c_r3_probe_%' AND NOT (
         r.rolname='goal_c_r3_probe_api' AND m.roleid='goal_c_r3_probe_request'::regrole
         AND m.set_option AND NOT m.admin_option AND NOT m.inherit_option))
   OR EXISTS(SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname IN ('site_api','site_private','public') AND p.prosecdef
         AND (has_function_privilege('goal_c_r3_probe_api',p.oid,'EXECUTE')
            OR has_function_privilege('goal_c_r3_probe_request',p.oid,'EXECUTE')
            OR has_function_privilege('goal_c_r3_probe_registrar',p.oid,'EXECUTE')
            OR has_function_privilege('goal_c_r3_probe_verifier',p.oid,'EXECUTE')))
   OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('ecv_s3_internal_api_login','ecv_s3_registration_login') AND rolcanlogin)
   OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
 THEN RAISE EXCEPTION 'PHASE1_OPEN_PRECONDITIONS'; END IF;
END
$open$;
ALTER TABLE site_private.business_runtime DROP CONSTRAINT business_runtime_proof_verifier_ready_check;
ALTER TABLE site_private.resume_text_runtime DROP CONSTRAINT resume_text_runtime_enabled_check;
UPDATE site_private.business_runtime SET enabled=true,proof_verifier_ready=true;
UPDATE site_private.resume_text_runtime SET enabled=true;
UPDATE site_private.text_publication_runtime SET write_enabled=true;
UPDATE site_private.hosted_session_timebox
 SET seconds=300, verified_until=(SELECT max(approved_until) FROM goal_c_r3_private.pilot)
 WHERE singleton AND project_ref='__GOAL_C_PROJECT_REF__';
REVOKE ecv_s3_owner FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
