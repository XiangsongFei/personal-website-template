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
   OR inet_client_addr() IS NULL OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
   OR current_setting('transaction_isolation')<>'read committed'
   OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton
     AND project_ref='__GOAL_C_PROJECT_REF__' AND auth_issuer='https://__GOAL_C_PROJECT_REF__.supabase.co/auth/v1')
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
-- Continuity only, never an authorization source. Use one fresh Direct session
-- with ON_ERROR_STOP. A failed first transaction cannot commit this marker.
SELECT set_config('ecv.phase1_closed',jsonb_build_array('__GOAL_C_PROJECT_REF__',pg_backend_pid(),
   (SELECT backend_start FROM pg_stat_activity WHERE pid=pg_backend_pid()),
   current_setting('cluster_name'),(SELECT oid FROM pg_database WHERE datname=current_database()),
   (SELECT jsonb_object_agg(rolname,oid) FROM pg_roles WHERE rolname IN
     ('goal_c_r3_probe_api','goal_c_r3_probe_registrar','goal_c_r3_probe_verifier')))::text,false) IS NOT NULL AS stop_recorded;
COMMIT;

-- This phase cannot undo the already-committed closure above.
-- Read each recorded native tuple again, in a fresh stats snapshot, before signalling.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
DO $terminate$
DECLARE observed record;
BEGIN
 PERFORM pg_catalog.set_config('row_security','off',true); -- error on filtered evidence
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
   OR current_setting('server_version_num')<>'170012'
   OR inet_client_addr() IS NULL OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
   OR current_setting('transaction_isolation')<>'read committed'
 THEN RAISE EXCEPTION 'PHASE1_TERMINATE_SCOPE'; END IF;
 IF NOT pg_try_advisory_xact_lock(3303,5) THEN RAISE EXCEPTION 'PHASE1_TERMINATE_BUSY'; END IF;
 IF current_setting('ecv.phase1_closed',true) IS DISTINCT FROM jsonb_build_array('__GOAL_C_PROJECT_REF__',pg_backend_pid(),
   (SELECT backend_start FROM pg_stat_activity WHERE pid=pg_backend_pid()),
   current_setting('cluster_name'),(SELECT oid FROM pg_database WHERE datname=current_database()),
   (SELECT jsonb_object_agg(rolname,oid) FROM pg_roles WHERE rolname IN
     ('goal_c_r3_probe_api','goal_c_r3_probe_registrar','goal_c_r3_probe_verifier')))::text
 THEN RAISE EXCEPTION 'PHASE1_TERMINATE_SESSION'; END IF;

 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
     AND project_ref='__GOAL_C_PROJECT_REF__' AND auth_issuer='https://__GOAL_C_PROJECT_REF__.supabase.co/auth/v1')
   OR NOT EXISTS(SELECT FROM site_private.resume_text_runtime WHERE singleton AND NOT enabled)
   OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton
     AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
   OR NOT EXISTS(SELECT FROM site_private.hosted_session_timebox WHERE singleton
     AND project_ref='__GOAL_C_PROJECT_REF__' AND verified_until<=clock_timestamp())
   OR EXISTS(SELECT FROM goal_c_r3_private.scope)
   OR EXISTS(SELECT FROM goal_c_r3_private.pilot WHERE approved_until>clock_timestamp())
 THEN RAISE EXCEPTION 'PHASE1_TERMINATE_OPEN'; END IF;

 IF NOT pg_has_role('pg_read_all_stats','USAGE')
   OR (SELECT count(*) FROM pg_roles WHERE rolname IN
       ('goal_c_r3_probe_api','goal_c_r3_probe_registrar','goal_c_r3_probe_verifier')
       AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit)
       AND rolconnlimit=2)<>3
   OR EXISTS(SELECT FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member
     WHERE r.rolname IN ('goal_c_r3_probe_api','goal_c_r3_probe_registrar','goal_c_r3_probe_verifier'))
 THEN RAISE EXCEPTION 'PHASE1_TERMINATE_PRIVILEGES'; END IF;

 -- Scope by native login OID and database, never by a client-supplied
 -- label. A foreign-database residual fails the final check, but cannot
 -- veto revocation of the dedicated sessions in this database.
 PERFORM pg_stat_clear_snapshot();
 FOR observed IN
   SELECT a.pid,a.usesysid,a.usename,a.backend_start,a.datid,a.datname,a.client_addr,a.client_port,
          a.application_name IS DISTINCT FROM expected.app AS label_mismatch
   FROM pg_stat_activity a
   JOIN pg_roles r ON r.oid=a.usesysid AND r.rolname=a.usename
   JOIN (VALUES ('goal_c_r3_probe_api','goal-c-hosted-text'),
                ('goal_c_r3_probe_registrar','goal-c-phase1-registrar'),
                ('goal_c_r3_probe_verifier','goal-c-phase1-verifier')) AS expected(login,app)
     ON r.rolname=expected.login
   WHERE a.datname=current_database() AND a.datid=(SELECT oid FROM pg_database WHERE datname=current_database())
     AND a.backend_type='client backend' AND a.pid<>pg_backend_pid() AND a.backend_start IS NOT NULL
 LOOP
   IF NOT has_function_privilege('pg_catalog.pg_terminate_backend(integer,bigint)','EXECUTE')
     OR NOT pg_has_role('pg_signal_backend','USAGE')
   THEN RAISE EXCEPTION 'PHASE1_TERMINATE_NO_SIGNAL'; END IF;
   IF observed.client_addr IS NULL OR observed.client_port IS NULL
     OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=observed.pid AND ssl)
   THEN RAISE WARNING 'PHASE1_TRANSPORT_ANOMALY role %, pid %',observed.usename,observed.pid; END IF;
   IF observed.label_mismatch THEN
     RAISE WARNING 'PHASE1_LABEL_MISMATCH role %, pid %',observed.usename,observed.pid;
   END IF;
   PERFORM pg_stat_clear_snapshot();
   IF EXISTS(SELECT FROM pg_stat_activity a
      WHERE a.pid=observed.pid AND a.usesysid=observed.usesysid AND a.usename=observed.usename
      AND a.backend_type='client backend' AND a.datid=observed.datid
      AND a.backend_start=observed.backend_start AND a.datname=observed.datname
      AND a.client_addr IS NOT DISTINCT FROM observed.client_addr
      AND a.client_port IS NOT DISTINCT FROM observed.client_port)
   THEN
     IF NOT pg_terminate_backend(observed.pid,1000) THEN RAISE EXCEPTION 'PHASE1_BACKEND_NOT_TERMINATED'; END IF;
     RAISE NOTICE 'Stopped Phase 1 login %, PID %, backend_start %',
       observed.usename, observed.pid, observed.backend_start;
   END IF;
 END LOOP;
 PERFORM set_config('ecv.phase1_closed','',false);
 PERFORM pg_stat_clear_snapshot();
 IF EXISTS(SELECT FROM pg_stat_activity WHERE usename IN ('goal_c_r3_probe_api','goal_c_r3_probe_registrar','goal_c_r3_probe_verifier'))
 THEN RAISE EXCEPTION 'PHASE1_BACKENDS_REMAIN'; END IF;
END
$terminate$;
SELECT count(*) AS remaining_phase1_backends FROM pg_stat_activity
 WHERE usename IN ('goal_c_r3_probe_api','goal_c_r3_probe_registrar','goal_c_r3_probe_verifier');
COMMIT;
