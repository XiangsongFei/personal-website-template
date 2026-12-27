-- Reviewed physical retirement of this extension's listeners only. Keep
-- application data, grants on the original tables and the credential hook.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='12s';
SELECT pg_advisory_xact_lock(3303,5);
DO $detach$
DECLARE fn oid:=to_regprocedure('cv_recruit.retire_pending()'); baseline oid; original text;
BEGIN
 IF current_user<>'postgres' OR current_user<>session_user OR current_database()<>'postgres'
 OR current_setting('ecv.recruit_detach',true) IS DISTINCT FROM 'closed-events-v1'
 OR current_setting('server_version_num')<>'170012'
 OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
 OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND project_ref='__PROJECT__'
    AND auth_issuer='https://__PROJECT__.supabase.co/auth/v1')
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=fn AND proowner='postgres'::regrole
    AND prosecdef AND proconfig=ARRAY['search_path=""']
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='__EVENT_BODY__')
 OR has_function_privilege('authenticated','public.ecv_recruitment_v1(text,text)','EXECUTE')
 OR has_function_privilege('authenticated','cv_recruit.verify(text,text)','EXECUTE')
 OR has_schema_privilege('authenticated','cv_recruit','USAGE')
 THEN RAISE insufficient_privilege; END IF;
 LOCK TABLE cv_recruit.rollout IN SHARE ROW EXCLUSIVE MODE;
 IF (SELECT count(*) FROM cv_recruit.rollout WHERE NOT enabled AND NOT everyone)<>6
 OR NOT __EVENT_CONTRACT__ THEN RAISE insufficient_privilege; END IF;
 SELECT oid,pg_get_triggerdef(oid) INTO STRICT baseline,original FROM pg_trigger
  WHERE tgrelid='auth.users'::regclass AND tgname='ecv_owner_credential_changed'
   AND NOT tgisinternal AND tgenabled='O';
 -- Lock our own routine before checking the whole dependent set. No table
 -- ownership change, no role escalation, and no generic schema teardown.
 ALTER FUNCTION cv_recruit.retire_pending() COST 100;
 IF (SELECT count(*) FROM pg_depend WHERE refclassid='pg_proc'::regclass AND refobjid=fn)<>3
 OR (SELECT count(*) FROM pg_depend d JOIN pg_trigger t ON d.objid=t.oid
     WHERE d.refclassid='pg_proc'::regclass AND d.refobjid=fn AND d.classid='pg_trigger'::regclass
       AND d.deptype='n' AND t.tgfoid=fn AND NOT t.tgisinternal)<>3
 OR EXISTS(SELECT FROM pg_depend d JOIN pg_trigger t ON t.oid=d.refobjid
     WHERE d.refclassid='pg_trigger'::regclass AND t.tgfoid=fn)
 OR EXISTS(SELECT FROM pg_depend WHERE classid='pg_proc'::regclass AND objid=fn AND deptype IN ('e','i'))
 THEN RAISE insufficient_privilege; END IF;
 DROP FUNCTION cv_recruit.retire_pending() CASCADE;
 IF EXISTS(SELECT FROM pg_trigger WHERE tgfoid=fn)
 OR NOT EXISTS(SELECT FROM pg_trigger WHERE oid=baseline AND tgenabled='O' AND pg_get_triggerdef(oid)=original)
 THEN RAISE insufficient_privilege; END IF;
END $detach$;
COMMIT;
