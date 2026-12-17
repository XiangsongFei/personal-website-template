-- Only after the separate stop has committed. The managed table owner retains
-- the option to remove the inert object. No owner impersonation or CASCADE.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='15s';
SELECT pg_advisory_xact_lock(3303,5);
DO $gate$
BEGIN
 IF current_user<>session_user OR session_user<>'postgres' OR current_database()<>'postgres'
    OR current_setting('server_version_num')<>'170012'
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl IS TRUE)
    OR NOT EXISTS(SELECT FROM cv_product_private.runtime r JOIN pg_trigger t ON t.tgrelid='auth.users'::regclass
      WHERE singleton AND NOT enabled AND retired_at IS NULL AND activated_at IS NOT NULL
        AND project_ref='makwjnbubmrmopjhzror' AND t.tgname='ecv_owner_credential_changed'
        AND t.tgfoid='cv_product_private.record_credential_change()'::regprocedure
        AND pg_get_triggerdef(t.oid)=r.trigger_definition)
    OR EXISTS(SELECT FROM cv_product_private.sessions WHERE revoked_at IS NULL)
    OR EXISTS(SELECT FROM cv_product_gate.signing_key)
    OR has_function_privilege('authenticated','public.ecv_account_text_v1(text,text)','EXECUTE')
    OR has_function_privilege('authenticated','cv_product_gate.dispatch(text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'SAVE_RETIRE_DENIED'; END IF;
END
$gate$;
-- A false row predicate keeps the callback out of the Auth update path.
-- The retirement latch independently prevents new or old product admissions.
CREATE OR REPLACE TRIGGER ecv_owner_credential_changed AFTER UPDATE OF encrypted_password ON auth.users
 FOR EACH ROW WHEN (false) EXECUTE FUNCTION cv_product_private.record_credential_change();
UPDATE cv_product_private.runtime SET retired_at=clock_timestamp() WHERE singleton;
DO $check$
BEGIN
 IF NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='auth.users'::regclass
    AND tgname='ecv_owner_credential_changed' AND tgfoid='cv_product_private.record_credential_change()'::regprocedure
    AND pg_get_triggerdef(oid) LIKE '% WHEN (false) EXECUTE FUNCTION cv_product_private.record_credential_change()')
 THEN RAISE EXCEPTION 'SAVE_RETIRE_UNVERIFIED'; END IF;
END
$check$;
COMMIT;
SELECT NOT enabled AND retired_at IS NOT NULL,
 NOT EXISTS(SELECT FROM cv_product_private.sessions WHERE revoked_at IS NULL),
 NOT EXISTS(SELECT FROM cv_product_gate.signing_key)
 FROM cv_product_private.runtime WHERE singleton;
