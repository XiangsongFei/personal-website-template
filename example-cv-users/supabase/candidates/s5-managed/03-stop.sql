-- Reversible operational rollback, retaining all receipts, snapshots, addresses and private drafts.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='5s';
DO $$
BEGIN
 IF current_user<>'postgres' OR session_user<>current_user THEN RAISE insufficient_privilege; END IF;
 IF NOT (current_database()='ecv_s49_r02' AND inet_server_addr() IS NULL AND current_setting('listen_addresses')=''
    AND to_regclass('cv_product_private.s5_test_sessions') IS NOT NULL) THEN
   -- Only the independently verified non-production target may be considered.
   IF current_database()<>'postgres' OR current_setting('ecv.s5_target',true) IS DISTINCT FROM 'isolated-managed-release-closed'
      OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl IS TRUE)
      OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton
          AND project_ref=current_setting('ecv.s5_project',true)
          AND encode(sha256(convert_to(project_ref,'UTF8')),'hex')='d9d0b83f96ee87a9c178a19489dab2276944294ffa552857be51caba53836450'
          AND auth_issuer='https://'||project_ref||'.supabase.co/auth/v1')
   THEN RAISE insufficient_privilege; END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(3303,55);
 UPDATE cv_product_private.s5_runtime SET enabled=false,closes_at=NULL WHERE singleton;
 IF NOT FOUND OR EXISTS(SELECT FROM cv_product_private.s5_runtime WHERE enabled) THEN RAISE SQLSTATE 'PT503'; END IF;
END $$;
COMMIT;
