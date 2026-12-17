-- Offline rollback candidate. Stop dispatch and drain the service separately.
-- Retain the credential watermark and every revision. Never delete an account.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='15s';
SELECT pg_advisory_xact_lock(3303,5);
DO $stop$
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
    OR current_setting('server_version_num')<>'170012'
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl IS TRUE)
    OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND project_ref='makwjnbubmrmopjhzror'
         AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton)
 THEN RAISE EXCEPTION 'PRODUCT_STOP_SCOPE'; END IF;
END
$stop$;
UPDATE cv_product_private.runtime SET enabled=false WHERE singleton;
UPDATE cv_product_private.sessions SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL;
ALTER ROLE ecv_product_api NOLOGIN;
REVOKE ecv_product_request FROM ecv_product_api GRANTED BY postgres RESTRICT;
COMMIT;
-- After service shutdown, all four fields must be true on an independently
-- verified connection. Never infer connection zero from the Worker version.
SELECT NOT enabled AS writes_closed,
 NOT EXISTS(SELECT FROM cv_product_private.sessions WHERE revoked_at IS NULL) AS product_sessions_closed,
 NOT EXISTS(SELECT FROM pg_roles WHERE rolname='ecv_product_api' AND rolcanlogin) AND
 NOT pg_has_role('ecv_product_api','ecv_product_request','SET') AS login_closed,
 NOT EXISTS(SELECT FROM pg_stat_activity WHERE usename='ecv_product_api') AS connections_zero
 FROM cv_product_private.runtime WHERE singleton;
