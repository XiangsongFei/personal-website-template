-- Optional post-stop readback. Aggregate only the two approved synthetic
-- accounts. Positive counts require a scoped credentials/session review.
-- Do not delete Auth rows. Revoke via the authorized account logout flow.
BEGIN READ ONLY;
SET LOCAL search_path=pg_catalog;
SET LOCAL statement_timeout='8s';
DO $check$
BEGIN
 IF current_user<>'postgres' OR session_user<>current_user
    OR NOT EXISTS(SELECT FROM cv_product_private.s5_runtime WHERE singleton AND NOT enabled
       AND closes_at IS NULL AND opened_at IS NOT NULL)
    OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton
       AND project_ref=current_setting('ecv.s5_project',true)
       AND encode(sha256(convert_to(project_ref,'UTF8')),'hex')='d9d0b83f96ee87a9c178a19489dab2276944294ffa552857be51caba53836450'
       AND auth_issuer='https://'||project_ref||'.supabase.co/auth/v1')
    OR current_database()<>'postgres' OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl IS TRUE)
    OR NOT has_table_privilege(current_user,'auth.sessions','SELECT')
    OR row_security_active('auth.sessions'::regclass) OR row_security_active('cv_product_private.workspaces'::regclass)
 THEN RAISE insufficient_privilege; END IF;
END $check$;
WITH expected AS (
 SELECT w.owner_id,g.opened_at FROM cv_product_private.s5_runtime g
 JOIN cv_product_private.workspaces w ON
   (g.site_a=w.site_id AND g.seal_a=sha256(uuid_send(w.owner_id)||uuid_send(w.site_id)))
   OR (g.site_b=w.site_id AND g.seal_b=sha256(uuid_send(w.owner_id)||uuid_send(w.site_id)))
 WHERE g.singleton AND NOT g.enabled AND g.closes_at IS NULL AND g.opened_at IS NOT NULL
), remaining AS (
 SELECT count(*) n FROM expected e JOIN auth.sessions s
   ON s.user_id=e.owner_id AND s.created_at>=e.opened_at
)
SELECT (SELECT count(*) FROM expected)=2 AS scope_verified,
 CASE WHEN (SELECT count(*) FROM expected)=2 THEN n END AS remaining_session_rows,
 ((SELECT count(*) FROM expected)=2 AND n=0) AS no_remaining_session_rows
 FROM remaining;
COMMIT;
