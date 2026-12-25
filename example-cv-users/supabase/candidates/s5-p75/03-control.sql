-- Independent address-change gate. Turning it off never alters a public route.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='10s';
SELECT pg_advisory_xact_lock(3303,55);
-- @setting
DO $control$
DECLARE op text:=current_setting('ecv.s5_rename',true);
BEGIN
 IF session_user<>'postgres' OR current_user<>session_user OR current_database()<>'postgres'
    OR current_setting('server_version_num')<>'170012' OR op NOT IN ('on','off') OR op IS NULL
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
    OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND project_ref='makwjnbubmrmopjhzror'
      AND auth_issuer='https://'||project_ref||'.supabase.co/auth/v1')
    OR to_regclass('cv_product_private.s5_address_changes') IS NULL
    OR to_regprocedure('cv_product_private.s5_rename_address(uuid,text,jsonb)') IS NULL
    OR (op='on' AND (NOT EXISTS(SELECT FROM cv_product_private.s5_policy WHERE singleton AND private_enabled AND publish_enabled AND visitor_enabled AND path_ready)
       OR NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND NOT enabled)))
 THEN RAISE insufficient_privilege; END IF;
 UPDATE cv_product_private.s5_policy SET rename_enabled=(op='on') WHERE singleton;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
END $control$;
COMMIT;
