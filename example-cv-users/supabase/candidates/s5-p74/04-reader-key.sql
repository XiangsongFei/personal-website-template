-- Once only. No literal credential in SQL or in the response. The client
-- supplies only a short-lived encryption public key and the fixed target.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL statement_timeout='10s';
SET LOCAL lock_timeout='2s';
DO $scope$
BEGIN
 IF current_user<>session_user OR current_user<>'postgres' OR current_database()<>'postgres'
   OR current_setting('server_version_num')<>'170012'
   OR current_setting('ecv.s5_target',true) IS DISTINCT FROM 'signed-read-v1-key'
   OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
   OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND enabled
      AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
   OR NOT EXISTS(SELECT FROM cv_product_private.s5_policy WHERE singleton AND private_enabled
      AND NOT visitor_enabled AND NOT publish_enabled)
   OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='public.ecv_s5_visit_v1(text,text)'::regprocedure
      AND proowner='ecv_s5_read_auth'::regrole AND prosecdef)
   OR EXISTS(SELECT FROM cv_s5_gate.reader_key)
   OR EXISTS(SELECT FROM cv_product_private.s5_events)
   OR NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND NOT enabled)
 THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(3303,55);
END $scope$;
INSERT INTO cv_s5_gate.reader_key(singleton,secret) VALUES(true,encode(extensions.gen_random_bytes(32),'hex'))
 RETURNING encode(extensions.pgp_pub_encrypt(secret,extensions.dearmor(current_setting('ecv.s5_recipient'))),'hex') AS sealed;
COMMIT;
