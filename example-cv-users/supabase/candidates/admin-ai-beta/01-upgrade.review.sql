-- REVIEW CANDIDATE. This is not the initial meter.sql install.
-- Requires AI closed, zero budgets, and a drained pilot. No receipt changes.
BEGIN;
SET LOCAL search_path TO pg_catalog;
SET LOCAL lock_timeout TO '2s';
SET LOCAL statement_timeout TO '15s';
SELECT pg_advisory_xact_lock(3303,5);
SELECT pg_advisory_xact_lock(3305,41);

DO $guard$
DECLARE
 f pg_proc%ROWTYPE;
 audit record;
 failures text[] := ARRAY[]::text[];
 admission_sha text;
 dispatcher_sha text;
BEGIN
 FOR audit IN SELECT * FROM (VALUES
   ('installer', current_user='postgres'),
   ('writer_no_effective_set', NOT pg_has_role('postgres','ecv_product_writer','SET')),
   ('writer_no_effective_inherit', NOT pg_has_role('postgres','ecv_product_writer','USAGE')),
   -- The bootstrap grant to the installer may be ADMIN-only. No other incoming
   -- writer membership or additional grantor/scope is part of the sealed baseline.
   ('writer_memberships', NOT EXISTS(SELECT FROM pg_auth_members
     WHERE roleid='ecv_product_writer'::regrole
       AND NOT (member='postgres'::regrole AND grantor=10::oid
         AND admin_option AND NOT inherit_option AND NOT set_option))),
   ('writer_no_create', NOT has_schema_privilege('ecv_product_writer','cv_product_api','CREATE')),
   ('ai_closed', EXISTS(SELECT FROM cv_product_private.ai_runtime WHERE singleton AND NOT enabled)),
   ('ai_zero_budget', EXISTS(SELECT FROM cv_product_private.ai_runtime
     WHERE singleton AND day_limit_nanos=0 AND month_limit_nanos=0)),
   ('ai_drained_no_live_pending', NOT EXISTS(SELECT FROM cv_product_private.ai_receipts
     WHERE state='pending' AND started_at>clock_timestamp()-interval '2 minutes'))
 ) AS checks(label, ok)
 LOOP
   RAISE NOTICE 'AI_BETA_GUARD % %', audit.label, CASE WHEN audit.ok THEN 'PASS' ELSE 'FAIL' END;
   IF audit.ok IS NOT TRUE THEN failures := array_append(failures,audit.label); END IF;
 END LOOP;
 IF cardinality(failures)>0 THEN
   RAISE EXCEPTION 'AI_BETA_REQUIRES_CLOSED_ZERO_DRAINED'
     USING DETAIL = array_to_string(failures,',');
 END IF;

 SELECT * INTO f FROM pg_proc
   WHERE oid=to_regprocedure('cv_product_api.owner_ai_admission(text,jsonb)');
 admission_sha := encode(sha256(convert_to(f.prosrc,'UTF8')),'hex');
 dispatcher_sha := encode(sha256(convert_to(
   pg_get_functiondef(to_regprocedure('cv_product_gate.dispatch(text,text)')),'UTF8')),'hex');
 RAISE NOTICE 'AI_BETA_GUARD_SHA admission_body=% dispatcher_definition=%',
   coalesce(admission_sha,'missing'), coalesce(dispatcher_sha,'missing');
 FOR audit IN SELECT * FROM (VALUES
   ('admission_definition', f.oid IS NOT NULL AND f.proowner='ecv_product_writer'::regrole AND f.prosecdef),
   ('admission_body_sha256', admission_sha='d34b10373964537054a4efaf28e9e756602391741d659d3b21a4a2bd1e76a79a'),
   ('admission_proconfig_search_path', 'search_path=""'=ANY(f.proconfig)),
   ('admission_proconfig_timezone', 'TimeZone=UTC'=ANY(f.proconfig)),
   -- Exact ordered catalog representation of the sealed CREATE FUNCTION.
   -- Reject NULL, altered entries, duplicates, missing or additional settings.
   ('admission_proconfig_exact', f.proconfig IS NOT DISTINCT FROM ARRAY['search_path=""','TimeZone=UTC']),
   ('signed_dispatcher_sha256', dispatcher_sha='336f99ebc86d0d6264dd383fca7c1f4511f1e15ca5ff7f61019d01aa09967aa0'),
   ('admission_request_execute', has_function_privilege('ecv_product_request',f.oid,'EXECUTE')),
   ('admission_no_public_execute', NOT EXISTS(SELECT FROM
     aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a
     WHERE a.grantee=0 AND a.privilege_type='EXECUTE')),
   ('admission_no_client_execute', NOT EXISTS(SELECT FROM
     unnest(ARRAY['anon','authenticated','authenticator','service_role']) AS r(role_name)
     WHERE has_function_privilege(r.role_name,f.oid,'EXECUTE'))),
   ('runtime_rls_forced', EXISTS(SELECT FROM pg_class
     WHERE oid=to_regclass('cv_product_private.ai_runtime') AND relrowsecurity AND relforcerowsecurity)),
   ('receipts_rls_forced', EXISTS(SELECT FROM pg_class
     WHERE oid=to_regclass('cv_product_private.ai_receipts') AND relrowsecurity AND relforcerowsecurity))
 ) AS checks(label, ok)
 LOOP
   RAISE NOTICE 'AI_BETA_GUARD % %', audit.label, CASE WHEN audit.ok THEN 'PASS' ELSE 'FAIL' END;
   IF audit.ok IS NOT TRUE THEN failures := array_append(failures,audit.label); END IF;
 END LOOP;
 IF cardinality(failures)>0 THEN
   RAISE EXCEPTION 'AI_BETA_BASELINE_MISMATCH'
     USING DETAIL = array_to_string(failures,',');
 END IF;
END
$guard$;

ALTER TABLE cv_product_private.ai_runtime
 ADD COLUMN per_account_daily_limit integer DEFAULT 3
   CHECK (per_account_daily_limit BETWEEN 1 AND 1000),
 ADD COLUMN min_request_interval_seconds integer NOT NULL DEFAULT 20
   CHECK (min_request_interval_seconds BETWEEN 5 AND 20);
GRANT ecv_product_writer TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
GRANT CREATE ON SCHEMA cv_product_api TO ecv_product_writer;
SET LOCAL ROLE ecv_product_writer;
DO $replace$
DECLARE prior pg_proc%ROWTYPE; result pg_proc%ROWTYPE; def text; new_body text;
BEGIN
 SELECT * INTO STRICT prior FROM pg_proc WHERE oid='cv_product_api.owner_ai_admission(text,jsonb)'::regprocedure;
 def:=pg_get_functiondef(prior.oid);
 IF position(prior.prosrc IN def)=0 THEN RAISE EXCEPTION 'AI_BETA_DEFINITION_UNRECOGNIZED'; END IF;
 new_body:=prior.prosrc;
 IF position($from$r.started_at>now_at-interval '20 seconds'$from$ IN new_body)=0 THEN RAISE EXCEPTION 'AI_BETA_PATCH_ANCHOR'; END IF;
 new_body:=replace(new_body,$from$r.started_at>now_at-interval '20 seconds'$from$,$to$r.started_at>now_at-make_interval(secs=>cfg.min_request_interval_seconds)$to$);
 IF position($from$IF (SELECT count(*) FROM cv_product_private.ai_receipts r
     WHERE r.uid=actor_uid AND r.started_at>=utc_day AND r.started_at<utc_day+interval '1 day')>=3$from$ IN new_body)=0 THEN RAISE EXCEPTION 'AI_BETA_PATCH_ANCHOR'; END IF;
 new_body:=replace(new_body,$from$IF (SELECT count(*) FROM cv_product_private.ai_receipts r
     WHERE r.uid=actor_uid AND r.started_at>=utc_day AND r.started_at<utc_day+interval '1 day')>=3$from$,$to$IF (cfg.per_account_daily_limit IS NOT NULL AND (SELECT count(*) FROM cv_product_private.ai_receipts r
     WHERE r.uid=actor_uid AND r.started_at>=utc_day AND r.started_at<utc_day+interval '1 day')>=cfg.per_account_daily_limit)$to$);
 EXECUTE replace(def,prior.prosrc,new_body);
 SELECT * INTO STRICT result FROM pg_proc WHERE oid=prior.oid;
 IF result.proowner IS DISTINCT FROM prior.proowner OR result.proacl IS DISTINCT FROM prior.proacl
    OR result.prosecdef IS DISTINCT FROM prior.prosecdef OR result.proconfig IS DISTINCT FROM prior.proconfig
    OR encode(sha256(convert_to(result.prosrc,'UTF8')),'hex')<>'2b43955f1ca149cf81fc23fc7abfbc7090fbc1525bef0101cd49095f2ec52390'
 THEN RAISE EXCEPTION 'AI_BETA_FUNCTION_READBACK_MISMATCH'; END IF;
END
$replace$;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv_product_api FROM ecv_product_writer;
REVOKE ecv_product_writer FROM postgres GRANTED BY postgres RESTRICT;

DO $final$
BEGIN
 IF pg_has_role('postgres','ecv_product_writer','SET')
    OR pg_has_role('postgres','ecv_product_writer','USAGE')
    -- PostgreSQL 16+ may leave the non-superuser creator's original ADMIN-only
    -- membership. Do not confuse it with the temporary grant made by postgres.
    OR EXISTS(SELECT FROM pg_auth_members
      WHERE roleid='ecv_product_writer'::regrole
        AND NOT (member='postgres'::regrole AND grantor=10::oid
          AND admin_option AND NOT inherit_option AND NOT set_option))
    OR has_schema_privilege('ecv_product_writer','cv_product_api','CREATE')
    OR NOT EXISTS(SELECT FROM cv_product_private.ai_runtime
         WHERE singleton AND NOT enabled AND day_limit_nanos=0 AND month_limit_nanos=0 AND per_account_daily_limit=3 AND min_request_interval_seconds=20)
 THEN RAISE EXCEPTION 'AI_BETA_FINAL_READBACK_MISMATCH'; END IF;
END
$final$;
COMMIT;
