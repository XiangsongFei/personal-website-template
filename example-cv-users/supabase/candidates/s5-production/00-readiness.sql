-- Read-only discovery, not permission to install. No account rows or keys.
BEGIN READ ONLY;
SET LOCAL search_path=pg_catalog;
SET LOCAL statement_timeout='5s';
SELECT current_setting('server_version_num') AS pg_version,
       current_user='postgres' AND session_user=current_user AS installer,
       EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl) AS tls,
       (SELECT count(*)=1 AND bool_and(project_ref='makwjnbubmrmopjhzror'
         AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
        FROM cv_product_private.runtime WHERE singleton) AS target_matches,
       (SELECT count(*)=2 FROM pg_class WHERE oid IN
        (to_regclass('cv_product_private.workspaces'),to_regclass('cv_product_private.revisions'))
         AND relrowsecurity AND relforcerowsecurity) AS forced_rls,
       (SELECT count(*)=2 FROM pg_proc WHERE
         ((oid=to_regprocedure('cv_product_gate.dispatch(text,text)') AND proowner=to_regrole('ecv_product_request'))
          OR (oid=to_regprocedure('cv_product_private.actor(boolean)') AND proowner=to_regrole('postgres')))
         AND prosecdef AND proconfig=ARRAY['search_path=""']) AS trusted_functions,
       to_regclass('cv_product_private.s5_runtime') IS NOT NULL AS has_s5_runtime,
       to_regnamespace('cv_s5_gate') IS NOT NULL AS has_s5_gate,
       (SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace
        AND proname IN ('ecv_s5_text_v1','ecv_s5_public_v1','ecv_s5_draft_v1')) AS prior_endpoints;
SELECT name, r.oid IS NOT NULL AS present, pg_has_role(current_user,r.oid,'SET') AS can_set,
       NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolinherit OR rolreplication) AS restricted
FROM (VALUES ('ecv_product_writer'),('ecv_product_request'),('ecv_s5_public_reader')) AS roles(name)
LEFT JOIN pg_roles r ON r.rolname=roles.name;
ROLLBACK;
