BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SELECT pg_advisory_xact_lock(3303,5);
DO $$ BEGIN
 IF current_user<>'postgres' OR current_setting('ecv.recruit_stop',true) IS DISTINCT FROM 'v70-stop'
 OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl) THEN RAISE insufficient_privilege; END IF;
END $$;
UPDATE cv_recruit.rollout SET enabled=false,everyone=false,generation=generation+1 WHERE enabled OR everyone;
REVOKE EXECUTE ON FUNCTION public.ecv_recruitment_v1(text,text) FROM authenticated;
REVOKE USAGE ON SCHEMA cv_recruit FROM authenticated;
GRANT ecv_product_request TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
SET LOCAL ROLE ecv_product_request;
REVOKE EXECUTE ON FUNCTION cv_recruit.verify(text,text) FROM authenticated;
RESET ROLE;
REVOKE ecv_product_request FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
