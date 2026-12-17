-- Separate, closed activation. No login, grant or signing key is created.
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
    OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND NOT enabled AND enabled_since IS NULL
      AND activated_at IS NULL AND retired_at IS NULL AND project_ref='makwjnbubmrmopjhzror')
    OR EXISTS(SELECT FROM cv_product_gate.signing_key)
    OR EXISTS(SELECT FROM cv_product_private.sessions)
    OR EXISTS(SELECT FROM cv_product_private.credential_watermarks)
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.record_credential_change()'::regprocedure
       AND proowner='ecv_product_watermark'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
       AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='__MARK_HASH__')
    OR EXISTS(SELECT FROM pg_trigger WHERE tgrelid='auth.users'::regclass AND NOT tgisinternal)
 THEN RAISE EXCEPTION 'SAVE_ACTIVATION_DENIED'; END IF;
END
$gate$;
CREATE TRIGGER ecv_owner_credential_changed AFTER UPDATE OF encrypted_password ON auth.users
 FOR EACH ROW WHEN (OLD.encrypted_password IS DISTINCT FROM NEW.encrypted_password)
 EXECUTE FUNCTION cv_product_private.record_credential_change();
UPDATE cv_product_private.runtime SET activated_at=clock_timestamp(),
 trigger_definition=pg_get_triggerdef(t.oid)
 FROM pg_trigger t WHERE singleton AND t.tgrelid='auth.users'::regclass
 AND t.tgname='ecv_owner_credential_changed' AND t.tgenabled='O';
DO $bound$
BEGIN
 IF NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND NOT enabled
    AND activated_at IS NOT NULL AND trigger_definition IS NOT NULL)
 THEN RAISE EXCEPTION 'SAVE_ACTIVATION_UNVERIFIED'; END IF;
END
$bound$;
COMMIT;
