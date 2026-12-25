-- Local-only. Hosted activation requires independent authorization.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
DO $$
BEGIN
 IF session_user<>'postgres' OR session_user<>current_user OR current_database()<>'ecv_s49_r02'
    OR current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL
    OR to_regprocedure('cv_product_private.s5_test_session(uuid,uuid,boolean)') IS NULL
 THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(3303,55);
 UPDATE cv_product_private.s5_runtime SET enabled=true,closes_at=clock_timestamp()+interval '2 hours' WHERE singleton AND NOT enabled;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT409'; END IF;
END $$;
COMMIT;
