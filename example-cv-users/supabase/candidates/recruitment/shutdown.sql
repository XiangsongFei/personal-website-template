BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SELECT pg_advisory_xact_lock(3303,5);
DO $$ BEGIN
 IF current_user<>'postgres' OR current_user<>session_user OR current_database()<>'postgres'
 OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND project_ref='__PROJECT__'
   AND auth_issuer='https://__PROJECT__.supabase.co/auth/v1')
 OR current_setting('ecv.recruit_stop',true) IS DISTINCT FROM 'v70-stop'
 OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl) THEN RAISE insufficient_privilege; END IF;
END $$;
UPDATE cv_recruit.rollout SET enabled=false,everyone=false,generation=generation+1 WHERE enabled OR everyone;
REVOKE EXECUTE ON FUNCTION public.ecv_recruitment_v1(text,text) FROM authenticated;
REVOKE USAGE ON SCHEMA cv_recruit FROM authenticated;
-- Revoke only the grant made in this transaction. Never consume an existing membership.
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_auth_members WHERE member='postgres'::regrole AND grantor='postgres'::regrole
   AND roleid='ecv_product_request'::regrole) OR pg_has_role('postgres','ecv_product_request','SET')
 THEN RAISE insufficient_privilege; END IF;
END $$;
GRANT ecv_product_request TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
SET LOCAL ROLE ecv_product_request;
REVOKE EXECUTE ON FUNCTION cv_recruit.verify(text,text) FROM authenticated;
RESET ROLE;
REVOKE ecv_product_request FROM postgres GRANTED BY postgres RESTRICT;
DO $$ BEGIN
 IF EXISTS(SELECT FROM cv_recruit.rollout WHERE enabled OR everyone)
 OR has_function_privilege('authenticated','public.ecv_recruitment_v1(text,text)','EXECUTE')
 OR has_function_privilege('authenticated','cv_recruit.verify(text,text)','EXECUTE')
 OR pg_has_role('postgres','ecv_product_request','SET') THEN RAISE insufficient_privilege; END IF;
END $$;
COMMIT;
