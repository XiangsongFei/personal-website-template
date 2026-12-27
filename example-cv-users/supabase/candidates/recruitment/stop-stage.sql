-- One module per transaction. No grant, user delete, role change or reopen.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='15s';
SELECT pg_advisory_xact_lock(3303,5);
DO $step$
BEGIN
 IF current_user<>'postgres' OR session_user<>current_user OR current_database()<>'postgres'
 OR current_setting('ecv.recruit_stop',true) IS DISTINCT FROM 'v70-stop'
 OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
 OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND project_ref='__PROJECT__')
 OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='cv_recruit.rollout'::regclass
   AND tgname='change_fence' AND tgenabled='O' AND tgfoid='cv_recruit.fence_rollout()'::regprocedure)
 THEN RAISE insufficient_privilege; END IF;
 UPDATE cv_recruit.rollout SET enabled=false,everyone=false WHERE stage=__STAGE__ AND generation=__GEN__ AND (enabled OR everyone);
 IF NOT FOUND THEN RAISE SQLSTATE 'PT409'; END IF;
 IF EXISTS(SELECT FROM cv_recruit.rollout WHERE stage=__STAGE__ AND (enabled OR everyone OR generation<>__GEN__+1))
 THEN RAISE insufficient_privilege;END IF;
END $step$;
COMMIT;
