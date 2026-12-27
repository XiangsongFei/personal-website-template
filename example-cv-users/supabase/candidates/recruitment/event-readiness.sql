-- Metadata only. A false result keeps the physical installation on hold.
-- No BYPASSRLS checks against application data, secrets or Auth records.
BEGIN READ ONLY;
SET LOCAL search_path=pg_catalog;
SET LOCAL statement_timeout='4s';
WITH needed(rel,hook) AS (
 VALUES ('auth.users'::regclass,'recruit_identity'),
        ('cv_product_private.accounts'::regclass,'recruit_access'),
        ('cv_product_private.s5_suspended'::regclass,'recruit_suspension')
), checks AS (
 SELECT rel,has_table_privilege(current_user,rel,'TRIGGER') AS attach,
   pg_has_role(current_user,c.relowner,'USAGE') AS detach,
   EXISTS(SELECT FROM pg_trigger t WHERE t.tgrelid=rel AND t.tgname=hook) AS occupied
 FROM needed n JOIN pg_class c ON c.oid=rel
)
SELECT jsonb_build_object(
 'allStagesClosed',(SELECT count(*)=6 FROM cv_recruit.rollout WHERE NOT enabled AND NOT everyone),
 'sameRole',current_user=session_user AND current_user='postgres',
 'encrypted',EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl),
 'baseline',EXISTS(SELECT FROM pg_trigger WHERE tgrelid='auth.users'::regclass AND tgname='ecv_owner_credential_changed' AND tgenabled='O'),
 'attachmentPrivilege',count(*)=3 AND bool_and(attach),
 'reversibleBySameRole',count(*)=3 AND bool_and(detach),
 'alreadyAttached',bool_or(occupied))
FROM checks;
COMMIT;
