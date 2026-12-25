-- Use transaction-local inputs. Stop expires the same row immediately by
-- moving its interval into the past. Never rotate the existing product signer.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='10s';
DO $admit$
DECLARE
 owner_uid uuid:=current_setting('ecv.s5_uid',true)::uuid;
 owner_site uuid;
 action text:=current_setting('ecv.s5_action',true);
 moment timestamptz;
BEGIN
 IF current_database()<>'postgres' OR current_user<>'postgres' OR current_user<>session_user
    OR current_setting('server_version_num')<>'170012' OR owner_uid IS NULL
    OR action IS NULL OR action NOT IN ('private-60','stop')
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
    OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton
       AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
 THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(3303,55);
 moment:=clock_timestamp();
 IF action='stop' THEN
   UPDATE cv_product_private.s5_private_admission SET ends_at=moment
    WHERE singleton AND owner_id=owner_uid AND starts_at<moment AND ends_at>moment;
   IF EXISTS(SELECT FROM cv_product_private.s5_private_admission WHERE ends_at>moment)
    THEN RAISE insufficient_privilege; END IF;
   RETURN;
 END IF;
 IF NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND enabled)
    OR NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND NOT enabled)
    OR NOT EXISTS(SELECT FROM cv_product_private.ai_runtime WHERE singleton AND enabled)
    OR NOT EXISTS(SELECT FROM cv_product_gate.signing_key WHERE singleton)
    OR NOT EXISTS(SELECT FROM auth.users WHERE id=owner_uid AND email_confirmed_at IS NOT NULL
       AND is_anonymous IS FALSE AND deleted_at IS NULL AND (banned_until IS NULL OR banned_until<=moment))
    OR EXISTS(SELECT FROM cv_product_private.s5_private_admission WHERE owner_id<>owner_uid OR ends_at>moment)
 THEN RAISE insufficient_privilege; END IF;
 SELECT site_id INTO STRICT owner_site FROM cv_product_private.workspaces WHERE owner_id=owner_uid;
 INSERT INTO cv_product_private.s5_private_admission(singleton,owner_id,site_id,hostname,starts_at,ends_at)
   VALUES(true,owner_uid,owner_site,'xiangsongfei.sites.example-cv.com',moment,moment+interval '60 minutes')
 ON CONFLICT(singleton) DO UPDATE SET starts_at=excluded.starts_at,ends_at=excluded.ends_at
   WHERE s5_private_admission.owner_id=owner_uid AND s5_private_admission.site_id=owner_site
   AND s5_private_admission.ends_at<=moment;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
END $admit$;
SELECT count(*) FILTER(WHERE starts_at<=clock_timestamp() AND ends_at>clock_timestamp()) AS active,max(ends_at) AS ends_at
 FROM cv_product_private.s5_private_admission;
COMMIT;
