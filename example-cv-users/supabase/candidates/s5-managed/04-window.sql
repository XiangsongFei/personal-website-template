-- Optional one-shot private trial. Never shipped as a migration. No permanent
-- grants or changes to Auth, signing keys, prior runtimes, or historical data.
-- The caller supplies the approved UID/site pairs and their external deadline
-- as transaction-independent session settings on an isolated admin connection.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='4s';
SET LOCAL statement_timeout='15s';
DO $window$
DECLARE
 local_fixture boolean:=current_database()='ecv_s49_r02' AND inet_server_addr() IS NULL
     AND current_setting('listen_addresses')='' AND to_regclass('cv_product_private.s5_test_sessions') IS NOT NULL;
 user_a uuid:=nullif(current_setting('ecv.s5_uid_a',true),'')::uuid;
 user_b uuid:=nullif(current_setting('ecv.s5_uid_b',true),'')::uuid;
 target_a uuid:=nullif(current_setting('ecv.s5_site_a',true),'')::uuid;
 target_b uuid:=nullif(current_setting('ecv.s5_site_b',true),'')::uuid;
 minutes integer:=nullif(current_setting('ecv.s5_minutes',true),'')::integer;
 cutoff timestamptz:=nullif(current_setting('ecv.s5_deadline',true),'')::timestamptz;
 start_at timestamptz;
BEGIN
 IF current_user<>'postgres' OR session_user<>current_user OR current_setting('server_version_num')<>'170012'
    OR current_setting('ecv.s5_target',true) IS DISTINCT FROM 'isolated-managed-window'
    OR user_a IS NULL OR user_b IS NULL OR target_a IS NULL OR target_b IS NULL
    OR user_a=user_b OR target_a=target_b OR minutes IS NULL OR minutes NOT BETWEEN 1 AND 90
    OR cutoff IS NULL OR NOT isfinite(cutoff)
 THEN RAISE invalid_parameter_value; END IF;
 -- Serialize with key rotation and text shutdown in the same order as signing.
 PERFORM pg_advisory_xact_lock_shared(3303,5);
 PERFORM pg_advisory_xact_lock(3303,55);
 IF NOT EXISTS(SELECT FROM cv_product_gate.signing_key WHERE singleton) THEN RAISE insufficient_privilege; END IF;
 IF local_fixture IS NOT TRUE THEN
   IF current_database()<>'postgres' OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl IS TRUE)
      OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND enabled
          AND project_ref=current_setting('ecv.s5_project',true)
          AND encode(sha256(convert_to(project_ref,'UTF8')),'hex')='d9d0b83f96ee87a9c178a19489dab2276944294ffa552857be51caba53836450'
          AND auth_issuer='https://'||project_ref||'.supabase.co/auth/v1')
      OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('cv_product_private.actor(boolean)')
         AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
         AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=current_setting('ecv.s5_actor_sha256',true))
      OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('ecv_product_writer','ecv_product_request','ecv_s5_public_reader')
         AND (pg_has_role(current_user,oid,'SET') OR pg_has_role(current_user,oid,'USAGE')))
   THEN RAISE insufficient_privilege; END IF;
 END IF;
 IF NOT EXISTS(SELECT FROM cv_product_private.s5_runtime
      WHERE singleton AND NOT enabled AND closes_at IS NULL AND opened_at IS NULL FOR UPDATE)
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('cv_s5_gate.dispatch(text,text)')
      AND proowner='ecv_product_request'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""'])
    OR NOT has_function_privilege('authenticated','public.ecv_s5_text_v1(text,text)','EXECUTE')
    OR NOT has_function_privilege('anon','public.ecv_s5_public_v1(text,text)','EXECUTE')
    OR has_function_privilege('authenticated','public.ecv_s5_public_v1(text,text)','EXECUTE')
    OR has_function_privilege('anon','public.ecv_s5_text_v1(text,text)','EXECUTE')
    OR has_any_column_privilege('ecv_s5_public_reader','cv_product_private.revisions','SELECT')
    OR has_any_column_privilege('ecv_s5_public_reader','cv_product_private.workspaces','SELECT')
    OR has_column_privilege('ecv_s5_public_reader','cv_product_private.s5_runtime','seal_a','SELECT')
    OR has_column_privilege('ecv_s5_public_reader','cv_product_private.s5_runtime','seal_b','SELECT')
 THEN RAISE insufficient_privilege; END IF;

 -- Mismatched pairs cannot be admitted. The live lock rechecks ownership.
 IF (SELECT count(*) FROM cv_product_private.workspaces w
    WHERE (w.owner_id,w.site_id) IN ((user_a,target_a),(user_b,target_b)))<>2
 THEN RAISE insufficient_privilege; END IF;

 start_at:=clock_timestamp();
 IF start_at+make_interval(mins=>minutes)>cutoff OR cutoff>start_at+interval '12 hours'
 THEN RAISE invalid_parameter_value; END IF;
 IF local_fixture IS NOT TRUE THEN
   IF NOT EXISTS(SELECT FROM cv_s5_gate.pilot p
       JOIN cv_product_private.runtime r ON r.singleton AND r.enabled AND r.enabled_since=p.starts_at AND r.xmin=p.xmin
       JOIN cv_product_gate.signing_key k ON k.singleton AND k.xmin=p.xmin
       WHERE p.singleton AND p.enabled AND p.uid_a=user_a AND p.uid_b=user_b
         AND p.starts_at<=start_at AND start_at+make_interval(mins=>minutes)<=p.ends_at)
      OR EXISTS(SELECT FROM auth.sessions WHERE user_id IN (user_a,user_b))
      OR NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND NOT enabled)
      OR has_schema_privilege('authenticated','cv_product_gate','USAGE')
      OR has_function_privilege('authenticated','cv_product_gate.dispatch(text,text)','EXECUTE')
      OR has_function_privilege('authenticated','public.ecv_account_text_v1(text,text)','EXECUTE')
   THEN RAISE insufficient_privilege; END IF;
 END IF;
 UPDATE cv_product_private.s5_runtime SET
   opened_at=start_at,closes_at=start_at+make_interval(mins=>minutes),hard_deadline=cutoff,
   site_a=target_a,site_b=target_b,seal_a=sha256(uuid_send(user_a)||uuid_send(target_a)),
   seal_b=sha256(uuid_send(user_b)||uuid_send(target_b)),enabled=true
 WHERE singleton AND NOT enabled AND opened_at IS NULL AND closes_at IS NULL;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT409'; END IF;
END
$window$;
SELECT enabled,opened_at,closes_at,hard_deadline,site_a<>site_b AND seal_a<>seal_b AS distinct_pairs
 FROM cv_product_private.s5_runtime WHERE singleton;
COMMIT;
