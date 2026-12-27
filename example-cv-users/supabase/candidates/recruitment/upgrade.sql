-- In-place candidate for the first private installation only. Reject partial,
-- already upgraded or live installations. No new grant to a login role.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
SELECT pg_advisory_xact_lock(3303,5);
DO $pre$
BEGIN
 IF current_setting('ecv.recruit_upgrade',true) IS DISTINCT FROM 'closed-first-to-second'
 OR current_user<>'postgres' OR session_user<>current_user OR current_database()<>'postgres'
 OR current_setting('server_version_num')<>'170012'
 OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
 OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND enabled AND retired_at IS NULL
  AND project_ref='__PROJECT__' AND auth_issuer='https://__PROJECT__.supabase.co/auth/v1')
 OR NOT EXISTS(SELECT FROM cv_product_gate.signing_key WHERE singleton)
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.actor(boolean)'::regprocedure
  AND prosecdef AND proowner='postgres'::regrole AND proconfig=ARRAY['search_path=""']
  AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='__ACTOR__')
 OR (SELECT count(*) FROM pg_class WHERE oid IN ('cv_product_private.workspaces'::regclass,'cv_product_private.s5_suspended'::regclass,
   'cv_product_private.accounts'::regclass,'cv_product_gate.signing_key'::regclass,'cv_product_gate.seen'::regclass)
   AND relrowsecurity AND relforcerowsecurity)<>5
 OR EXISTS(SELECT FROM pg_namespace WHERE nspname IN ('talent','hr','inbox','matching','recruiting','platform','site_data'))
 OR EXISTS(SELECT FROM pg_auth_members WHERE grantor='postgres'::regrole AND member='postgres'::regrole
    AND roleid IN ('ecv_product_writer'::regrole,'ecv_product_request'::regrole))
 OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('ecv_product_writer','ecv_product_request') AND (rolcanlogin OR rolsuper OR rolbypassrls))
 OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('authenticated','anon','authenticator','service_role','postgres')
    AND (pg_has_role(oid,'ecv_product_writer','SET') OR pg_has_role(oid,'ecv_product_request','SET')))
 OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='cv_recruit' AND nspowner='postgres'::regrole)
 OR (SELECT count(*) FROM cv_recruit.rollout WHERE NOT enabled AND NOT everyone)<>6
 OR (SELECT count(*) FROM pg_class WHERE relnamespace='cv_recruit'::regnamespace AND relkind='r')<>20
 OR EXISTS(SELECT FROM pg_class t WHERE t.relnamespace='cv_recruit'::regnamespace AND t.relkind='r' AND
   (NOT t.relrowsecurity OR NOT t.relforcerowsecurity OR t.relowner<>'postgres'::regrole
     OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('authenticated','anon','authenticator','service_role')
       AND has_table_privilege(oid,t.oid,'SELECT,INSERT,UPDATE,DELETE'))))
 OR (SELECT count(*) FROM pg_trigger WHERE tgenabled='O' AND NOT tgisinternal AND
    (tgrelid,tgfoid,tgname) IN (('cv_recruit.rollout'::regclass,'cv_recruit.fence_rollout()'::regprocedure,'change_fence'),
     ('cv_recruit.cohort'::regclass,'cv_recruit.leave_cohort()'::regprocedure,'cohort_revocation')))<>2
 OR (SELECT encode(sha256(convert_to(string_agg(pg_get_functiondef(p.oid)||'/'||pg_get_userbyid(proowner),'/' ORDER BY p.proname COLLATE "C"),'UTF8')),'hex')
     FROM pg_proc p WHERE pronamespace='cv_recruit'::regnamespace OR oid='public.ecv_recruitment_v1(text,text)'::regprocedure)
       IS DISTINCT FROM '0c61890410b7a82204a2627b1250b5b7c3c92c0d226cf73997c611c94d64b2db'
 THEN RAISE insufficient_privilege; END IF;
END $pre$;
LOCK TABLE cv_recruit.rollout IN SHARE ROW EXCLUSIVE MODE;
-- Invalidate pending requests inherited from a closed stage. Keep evidence,
-- grants and historic role assignments in place. Never reopen a stage here.
UPDATE cv_recruit.membership_requests SET expires=clock_timestamp() WHERE expires>clock_timestamp();
UPDATE cv_recruit.tickets SET expires=clock_timestamp() WHERE used IS NULL AND expires>clock_timestamp();
UPDATE cv_recruit.intents SET state=CASE WHEN expires<=clock_timestamp() THEN 'expired' ELSE 'cancelled' END,seen=true WHERE state='pending';
GRANT ecv_product_writer TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
GRANT CREATE ON SCHEMA cv_recruit TO ecv_product_writer;
-- @columns
-- @fences
SET LOCAL ROLE ecv_product_writer;
-- @routines
RESET ROLE;
REVOKE CREATE ON SCHEMA cv_recruit FROM ecv_product_writer;
REVOKE ecv_product_writer FROM postgres GRANTED BY postgres RESTRICT;
DO $post$
BEGIN
 IF (SELECT count(*) FROM pg_class t WHERE t.relnamespace='cv_recruit'::regnamespace AND t.relkind='r' AND
     t.relrowsecurity AND t.relforcerowsecurity AND NOT EXISTS(
       SELECT FROM pg_roles WHERE rolname IN ('authenticated','anon','authenticator','service_role')
       AND has_table_privilege(oid,t.oid,'SELECT,INSERT,UPDATE,DELETE')))<>23
 OR EXISTS(SELECT FROM cv_recruit.rollout WHERE enabled OR everyone)
 OR pg_has_role(current_user,'ecv_product_writer','SET') THEN RAISE insufficient_privilege; END IF;
END $post$;
COMMIT;
