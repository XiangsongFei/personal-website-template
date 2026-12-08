-- Stop the dedicated Phase 1 logins and gates. Preserve drafts, watermarks and original-key journals.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
DO $target$
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
   OR current_setting('server_version_num')<>'170012'
   OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND project_ref='__GOAL_C_PROJECT_REF__')
 THEN RAISE EXCEPTION 'PHASE1_STOP_SCOPE'; END IF;
END
$target$;
SELECT pg_advisory_xact_lock(3303,5);
GRANT ecv_s3_owner TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;
UPDATE site_private.business_runtime SET enabled=false,proof_verifier_ready=false;
UPDATE site_private.resume_text_runtime SET enabled=false;
UPDATE site_private.text_publication_runtime SET write_enabled=false;
UPDATE site_private.hosted_session_timebox SET seconds=300,verified_until=clock_timestamp()-interval '1 second';
UPDATE site_private.proof_generations g SET revoked_at=clock_timestamp()
 WHERE g.revoked_at IS NULL AND EXISTS(SELECT FROM goal_c_r3_private.pilot p WHERE p.key_id=g.key_id);
DELETE FROM goal_c_r3_private.scope;
UPDATE goal_c_r3_private.pilot SET approved_until=least(approved_until,clock_timestamp());
ALTER ROLE goal_c_r3_probe_api NOLOGIN PASSWORD NULL;
ALTER ROLE goal_c_r3_probe_registrar NOLOGIN PASSWORD NULL;
ALTER ROLE goal_c_r3_probe_verifier NOLOGIN PASSWORD NULL;
REVOKE goal_c_r3_probe_request FROM goal_c_r3_probe_api;
ALTER TABLE site_private.business_runtime DROP CONSTRAINT IF EXISTS business_runtime_proof_verifier_ready_check;
ALTER TABLE site_private.business_runtime ADD CONSTRAINT business_runtime_proof_verifier_ready_check CHECK(NOT proof_verifier_ready);
ALTER TABLE site_private.resume_text_runtime DROP CONSTRAINT IF EXISTS resume_text_runtime_enabled_check;
ALTER TABLE site_private.resume_text_runtime ADD CONSTRAINT resume_text_runtime_enabled_check CHECK(NOT enabled);
REVOKE ecv_s3_owner FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;

-- This phase cannot undo the already-committed closure above.
-- Read each recorded native tuple again, in a fresh stats snapshot, before signalling.
DO $terminate$
DECLARE observed record;
BEGIN
 FOR observed IN SELECT pid,usename,backend_start,datname,application_name,client_addr
   FROM pg_stat_activity WHERE datname=current_database() AND backend_type='client backend'
   AND pid<>pg_backend_pid()
   AND usename IN ('goal_c_r3_probe_api','goal_c_r3_probe_registrar','goal_c_r3_probe_verifier')
 LOOP
   PERFORM pg_stat_clear_snapshot();
   IF EXISTS(SELECT FROM pg_stat_activity a WHERE a.pid=observed.pid AND a.usename=observed.usename
      AND a.backend_start=observed.backend_start AND a.datname=observed.datname
      AND a.application_name=observed.application_name AND a.client_addr IS NOT DISTINCT FROM observed.client_addr)
   THEN
     IF NOT pg_terminate_backend(observed.pid,1000) THEN RAISE EXCEPTION 'PHASE1_BACKEND_NOT_TERMINATED'; END IF;
     RAISE NOTICE 'Stopped Phase 1 login %, PID %, backend_start %, application %',
       observed.usename, observed.pid, observed.backend_start, observed.application_name;
   END IF;
 END LOOP;
 PERFORM pg_stat_clear_snapshot();
 IF EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND backend_type='client backend'
   AND usename IN ('goal_c_r3_probe_api','goal_c_r3_probe_registrar','goal_c_r3_probe_verifier'))
 THEN RAISE EXCEPTION 'PHASE1_BACKENDS_REMAIN'; END IF;
END
$terminate$;
SELECT 0 AS remaining_phase1_backends;
